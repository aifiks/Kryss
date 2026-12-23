/**
 * Sjeldenhetsvarsel-modul.
 *
 * Sjekker AO sin sanntidsvalidering (art x lokalitet x dato) via
 * /api/ao-rarity og viser en ⚠️-boks når AO returnerer en Warning.
 * Information alene vises ikke i v1 (bevisst terskel).
 *
 * Alle sjeldenhetskall som har blitt gjort på telefonen huskes lokalt i
 * localStorage (ao_rarity_cache_v1) for bruk i offline- og hybridmodus:
 * - Online-modus: henter alltid fersk informasjon fra server (og oppdaterer cachen).
 * - Hybrid-modus: bruker lokal cache direkte når den er yngre enn 180 dager. Er
 *   den over 180 dager gammel (LRSK/NSKF kan ha gjort endringer) eller mangler,
 *   hentes den fra server én om gangen.
 * - Offline-modus: bruker alltid lokal cache (uansett alder), aldri nettverkskall.
 *
 * Stille no-op ved uinnlogget bruker eller nettverks-/AO-feil — aldri en
 * feilmelding brukeren merker mens skjemaet fylles ut.
 */

import { getVisitTimeSpan, visitExists } from './visits.js';
import { getNetworkMode, isOfflineMode as isAppOfflineMode } from './offline-db.js';
import { aoAuthHeaders, oppdaterAoTokensFraRespons } from './api.js';
import {
  getHordalandOfflineAlert,
  getHordalandTaxonId,
  getLoadedHordalandRules,
  loadHordalandRules,
  resolveHordalandSiteContext,
} from './hordaland-rules.js';

const DEBOUNCE_MS = 400;
const RARITY_CACHE_KEY = 'ao_rarity_cache_v1';
const RARITY_SITE_AREAS_KEY = 'ao_site_areas_v1';
const RARITY_TTL_MS = 180 * 24 * 60 * 60 * 1000; // 180 dager

let debounceTimer = null;
let requestSeq = 0;
let lastKey = null;

// Sekvensiell kø så nettverkskall mot AO alltid kjører én om gangen
let fetchQueuePromise = Promise.resolve();

function enqueueRarityFetch(taskFn) {
  const next = fetchQueuePromise.then(() => taskFn()).catch(() => {});
  fetchQueuePromise = next;
  return next;
}

function isOfflineMode() {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  return isAppOfflineMode();
}

function loadRarityCache() {
  try {
    const raw = localStorage.getItem(RARITY_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (e) {
    return {};
  }
}

function saveRarityCache(cache) {
  try {
    localStorage.setItem(RARITY_CACHE_KEY, JSON.stringify(cache));
  } catch (e) {
    // localStorage full eller utilgjengelig - ignorer stille
  }
}

function loadSiteAreasMap() {
  try {
    const raw = localStorage.getItem(RARITY_SITE_AREAS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (e) {
    return {};
  }
}

function saveSiteArea(siteId, areasCsv) {
  if (!siteId || !areasCsv || typeof areasCsv !== 'string') return;
  try {
    const map = loadSiteAreasMap();
    map[String(siteId)] = areasCsv.trim();
    localStorage.setItem(RARITY_SITE_AREAS_KEY, JSON.stringify(map));
  } catch (e) {
    // ignorer
  }
}

function resolveAreasForSite(siteId, state) {
  if (!siteId) return null;
  if (state && typeof state.currentPlaceAreas === 'string' && state.currentPlaceAreas.trim()) {
    return state.currentPlaceAreas.trim();
  }
  const map = loadSiteAreasMap();
  return map[String(siteId)] || null;
}

const SKJERMING_RE = /skjerm(?:es|et|ast|ing|a)\b/i;
const RARITY_RULE_RE = /\b(?:sjelden|sjeldan|ekstremt|ikke funnet|ikkje funne|ikke spontan|ikkje spontan|uregelmessig|sparsom|sparsam|lrsk|nskf|beskrivelse|dokumentasjon)\b/i;

function extractMessageParts(headerOrMsg, body = '') {
  if (headerOrMsg && typeof headerOrMsg === 'object') {
    return {
      header: String(headerOrMsg.Header ?? headerOrMsg.header ?? '').trim(),
      body: String(headerOrMsg.Body ?? headerOrMsg.body ?? '').trim(),
    };
  }
  return {
    header: String(headerOrMsg ?? '').trim(),
    body: String(body ?? '').trim(),
  };
}

/**
 * Returnerer true når ei AO-melding berre handlar om skjerming (t.d. «Funn skjermes»),
 * ikkje sjeldenheit eller dokumentasjonskrav.
 */
export function isSkjermingOnlyMessage(headerOrMsg, body = '') {
  if (!headerOrMsg && !body) return false;
  const { header, body: cleanBody } = extractMessageParts(headerOrMsg, body);
  const combined = [header, cleanBody].filter(Boolean).join('\n');
  if (!combined || !SKJERMING_RE.test(combined)) return false;

  if (header) {
    if (RARITY_RULE_RE.test(header)) return false;
    if (SKJERMING_RE.test(header)) {
      for (const rawBlock of cleanBody.split(/\n\s*\n/)) {
        const block = rawBlock.trim();
        if (block && RARITY_RULE_RE.test(block) && !SKJERMING_RE.test(block)) {
          return false;
        }
      }
      return true;
    }
  }

  return !RARITY_RULE_RE.test(combined);
}

function mergeRarityMessages(first, second) {
  if (!first) return second || null;
  if (!second) return first || null;
  const p1 = extractMessageParts(first);
  const p2 = extractMessageParts(second);
  if (!p1.header && !p1.body) return second;
  if (!p2.header && !p2.body) return first;
  const parts = [p1, p2].map((p) => (p.header && p.body ? `${p.header}: ${p.body}` : (p.body || p.header)));
  return {
    Header: p1.header || p2.header,
    Body: parts.join('\n\n'),
  };
}

/**
 * Flytt rein skjermingsmelding frå `warning` til `information` slik at ho aldri
 * gir gul trekant eller konfetti, men framleis viser meldinga til brukaren.
 */
export function normalizeRarityMessages(warning, information = null) {
  if (warning && isSkjermingOnlyMessage(warning)) {
    return {
      warning: null,
      information: mergeRarityMessages(information, warning),
    };
  }
  return {
    warning: warning || null,
    information: information || null,
  };
}

/**
 * Slå opp sjeldenhetsdata i telefonens lokale cache.
 * Sjekker først på Areas-streng (delt mellom lokaliteter i samme kommune/region),
 * deretter direkte på siteId.
 *
 * @returns {{ warning: {Header?: string, Body?: string}|null, information?: {Header?: string, Body?: string}|null, ts: number, isStale: boolean } | null}
 */
export function getCachedRarity(taxonId, siteId, dateStr, state = null) {
  if (!taxonId || !siteId || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr || '')) return null;
  const cache = loadRarityCache();
  const areas = resolveAreasForSite(siteId, state);

  let entry = null;
  if (areas) {
    entry = cache[`areas:${areas}::${taxonId}::${dateStr}`] || null;
  }
  if (!entry) {
    entry = cache[`site:${siteId}::${taxonId}::${dateStr}`] || null;
  }
  if (!entry || typeof entry.ts !== 'number') return null;

  const isStale = Date.now() - entry.ts > RARITY_TTL_MS;
  const norm = normalizeRarityMessages(entry.warning || null, entry.information || null);
  return {
    warning: norm.warning,
    information: norm.information,
    ts: entry.ts,
    isStale,
  };
}

function normalizeRarityMessage(msg) {
  if (!msg) return null;
  if (typeof msg === 'string') {
    const trimmed = msg.trim();
    return trimmed ? { Header: trimmed, Body: '' } : null;
  }
  const headerVal = String(msg.Header ?? msg.header ?? '').trim();
  const bodyVal = String(msg.Body ?? msg.body ?? '').trim();
  return headerVal || bodyVal ? { Header: headerVal, Body: bodyVal } : null;
}

/**
 * Lagre sjeldenhetsresultat på telefonen for bruk i offline- og hybridmodus.
 */
export function setCachedRarity(taxonId, siteId, dateStr, areasCsv, warning, information = null) {
  if (!taxonId || !siteId || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr || '')) return;
  const now = Date.now();

  const norm = normalizeRarityMessages(
    normalizeRarityMessage(warning),
    normalizeRarityMessage(information),
  );
  const record = {
    warning: norm.warning,
    information: norm.information,
    ts: now,
  };

  const cache = loadRarityCache();
  cache[`site:${siteId}::${taxonId}::${dateStr}`] = record;

  if (areasCsv && typeof areasCsv === 'string' && areasCsv.trim()) {
    const cleanAreas = areasCsv.trim();
    cache[`areas:${cleanAreas}::${taxonId}::${dateStr}`] = record;
    saveSiteArea(siteId, cleanAreas);
  }

  saveRarityCache(cache);
  if (typeof document !== 'undefined' && typeof CustomEvent === 'function') {
    try {
      document.dispatchEvent(new CustomEvent('ao:rarity-updated', {
        detail: { taxonId, siteId, dateStr },
      }));
    } catch {
      // ignorer
    }
  }
}

function getAoHeaders() {
  return aoAuthHeaders();
}

function toDateOnly(dateOrIso) {
  const d = typeof dateOrIso === 'string' ? new Date(dateOrIso) : dateOrIso;
  if (isNaN(d.getTime())) return null;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Dato å sjekke sjeldenhet for: besøkets dato ved etterregistrering
 * (arter arver besøkets tidsspenn, se observations.js), ellers i dag.
 */
export function resolveRarityDate(state) {
  if (state && state.etterregVisitKey && visitExists(state.observations, state.etterregVisitKey)) {
    const span = getVisitTimeSpan(state.observations, state.etterregVisitKey);
    if (span && span.fra) {
      return toDateOnly(span.fra);
    }
  }
  return toDateOnly(new Date());
}

function hideRarityBox(dom) {
  if (dom.rarityWarning) {
    dom.rarityWarning.style.display = 'none';
    if (dom.rarityWarning.dataset) delete dom.rarityWarning.dataset.rarityLevel;
    dom.rarityWarning.classList?.remove('is-info');
  }
}

function showRarityBox(dom, warning, level = 'warning') {
  if (!dom.rarityWarning) return;
  const isInfo = level === 'info';
  const parts = extractMessageParts(warning);
  dom.rarityWarningHeader.textContent = parts.header;
  dom.rarityWarningBody.textContent = parts.body;
  if (dom.rarityWarning.dataset) {
    dom.rarityWarning.dataset.rarityLevel = isInfo ? 'info' : 'warning';
  }
  dom.rarityWarning.classList?.toggle('is-info', isInfo);
  const iconEl = dom.rarityWarning.querySelector?.('.rarity-warning-icon');
  if (iconEl) iconEl.textContent = isInfo ? 'ℹ️' : '⚠️';
  dom.rarityWarning.style.display = '';
}

function displayRarityResult(dom, warning, information) {
  const norm = normalizeRarityMessages(warning, information);
  if (norm.warning) {
    const msgToShow = norm.information && isSkjermingOnlyMessage(norm.information)
      ? mergeRarityMessages(norm.warning, norm.information)
      : norm.warning;
    showRarityBox(dom, msgToShow, 'warning');
  } else if (norm.information) {
    showRarityBox(dom, norm.information, 'info');
  } else {
    hideRarityBox(dom);
  }
}

function resetRarity(dom) {
  lastKey = null;
  // Kansellér en ventende debounce/fetch — uten dette kan et utdatert svar
  // dukke opp for en art/lokasjon brukeren allerede har forlatt.
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  requestSeq++;
  hideRarityBox(dom);
}

/**
 * Sjekk sjeldenhet for valgt art x lokalitet x dato (debounced, race-safe).
 *
 * - Offline-modus: bruker kun telefonens lokale cache (aldri nettverkskall).
 * - Hybrid-modus: bruker lokal cache direkte hvis yngre enn 180 dager. Hvis
 *   eldre enn 180 dager (eller ikke sjekket før), sjekkes /api/ao-rarity én om gangen.
 * - Online-modus: henter alltid fersk status fra /api/ao-rarity (og lagrer svaret
 *   i lokal cache for senere offline-/hybridbruk).
 */
function resolveEffectiveTaxonId(sp) {
  if (!sp) return null;
  if (sp.taxonId != null) return sp.taxonId;
  const hordTid = getHordalandTaxonId(sp);
  if (hordTid != null) return hordTid;
  if (sp.parentId != null) return sp.parentId;
  return null;
}

export function checkRarity(state, dom) {
  const sp = state.selectedSpecies;
  let taxonId = resolveEffectiveTaxonId(sp);
  const siteId = state.currentPlaceId;
  const mode = isOfflineMode() ? 'offline' : getNetworkMode();

  if (!sp || !siteId || (!taxonId && !sp.latinName && !sp.scientificName && !sp.latin)) {
    resetRarity(dom);
    return;
  }

  const dateStr = resolveRarityDate(state);
  if (!dateStr) {
    resetRarity(dom);
    return;
  }

  const speciesKey = taxonId || sp.latinName || sp.scientificName || sp.latin || '';
  const key = `${speciesKey}::${siteId}::${dateStr}::${mode}`;
  if (key === lastKey) return;
  lastKey = key;
  const seq = ++requestSeq;

  hideRarityBox(dom);
  if (debounceTimer) clearTimeout(debounceTimer);

  const cached = taxonId ? getCachedRarity(taxonId, siteId, dateStr, state) : null;

  if (cached && (cached.warning || cached.information)) {
    displayRarityResult(dom, cached.warning, cached.information);
  }

  // I offline-modus brukes kun lokal cache (aldri nettverkskall).
  // Mangler ferskt cacha ValidateSighting-svar, brukes Hordaland-reglene som offline-overstyring.
  if (mode === 'offline') {
    const hasFreshCache = Boolean(cached && !cached.isStale);
    if (!hasFreshCache && String(state?.selectedSpeciesGroup || '8') === '8' && resolveHordalandSiteContext(state).inHordaland) {
      const target = taxonId || sp;
      const offlineAlert = getHordalandOfflineAlert(target, state, dateStr);
      if (offlineAlert) {
        showRarityBox(dom, offlineAlert.msg, offlineAlert.level);
      } else {
        loadHordalandRules().then((loaded) => {
          if (!loaded || seq !== requestSeq || !isOfflineMode()) return;
          const lateAlert = getHordalandOfflineAlert(target, state, dateStr);
          if (lateAlert) showRarityBox(dom, lateAlert.msg, lateAlert.level);
        }).catch(() => {});
      }
    }
    return;
  }

  // I hybrid-modus brukes lokal cache uten nettverkskall så lenge den er under 180 dager gammel.
  // I online-modus hentes alltid fersk informasjon fra server.
  if (mode === 'hybrid' && cached && !cached.isStale) {
    return;
  }

  debounceTimer = setTimeout(() => {
    const headers = getAoHeaders();
    if (!headers['X-AO-Login-Token'] && !headers['X-AO3-Cookies']) return; // uinnlogget = stille no-op
    if (isOfflineMode()) return;

    // Kjør nettverkskallet sekvensielt (én om gangen)
    enqueueRarityFetch(async () => {
      if (seq !== requestSeq || isOfflineMode()) return; // art, sted eller nettverksmodus kan ha endret seg

      if (sp.taxonId == null && !getLoadedHordalandRules()) {
        await loadHordalandRules().catch(() => {});
        if (seq !== requestSeq || isOfflineMode()) return;
      }
      const fetchTaxonId = resolveEffectiveTaxonId(sp);
      if (!fetchTaxonId) return;

      try {
        const url = `/api/ao-rarity?taxonId=${encodeURIComponent(fetchTaxonId)}`
          + `&siteId=${encodeURIComponent(siteId)}&date=${encodeURIComponent(dateStr)}`;
        const resp = await fetch(url, { headers });
        if (!resp.ok) return;

        const data = await resp.json();
        if (!data || typeof data !== 'object') return;

        oppdaterAoTokensFraRespons(data);

        // Husk svaret på telefonen for senere offline- og hybridbruk
        if ('warning' in data || 'information' in data || 'areas' in data) {
          setCachedRarity(fetchTaxonId, siteId, dateStr, data.areas || null, data.warning || null, data.information || null);
        }

        if (seq !== requestSeq) return;

        if (data.warning || data.information || 'warning' in data || 'information' in data) {
          displayRarityResult(dom, data.warning || null, data.information || null);
        }
      } catch (e) {
        // Nettverksfeil e.l. - behold eventuelt cacha varsel på skjermen, stille no-op
      }
    });
  }, DEBOUNCE_MS);
}