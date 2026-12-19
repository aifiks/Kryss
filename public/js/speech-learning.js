/**
 * speech-learning.js — Sjølvlærande tekstpar for lokal taleattkjenning (råtekst → vald art).
 *
 * Lagrar dialekt- og uttalefeil lokalt i nettlesaren (100 % offline-først, null KI-tokens),
 * prioriterer lokale lærte par og valfri felles ordliste før eksakt/fuzzy-matching,
 * og handterer valfri anonym deling via offline utboks-kø.
 */

import { cleanTranscriptText } from './tale-matcher.js?v=0.26.0';

export const SPEECH_LEARNING_PAIRS_KEY = 'kryss_speech_pairs_v1';
export const SPEECH_LEARNING_SHARE_KEY = 'kryss_share_speech_corrections_v1';
export const SPEECH_LEARNING_OUTBOX_KEY = 'kryss_speech_outbox_v1';
export const SPEECH_LEARNING_COMMUNITY_CACHE_KEY = 'kryss_community_aliases_v1';

export const COMMUNITY_SYNC_INTERVAL_MS = 24 * 60 * 60 * 1000; // Maks éin gong per døgn

// Konfigurasjonskonstantar for anonym deling og felles ordliste (tom = deaktivert/hopp stille over)
export const COMMUNITY_ALIASES_URL = '';
export const SUBMIT_ALIAS_URL = '';

let runtimeConfig = {
  communityAliasesUrl: null,
  submitAliasUrl: null,
};

let onlineListenerRegistered = false;
let flushInFlight = null;

/**
 * Overstyrer endepunkt i køyretid eller testar.
 *
 * @param {{ communityAliasesUrl?: string | null, submitAliasUrl?: string | null }} [cfg]
 */
export function configureSpeechLearning(cfg = {}) {
  if ('communityAliasesUrl' in cfg) {
    runtimeConfig.communityAliasesUrl = cfg.communityAliasesUrl ?? null;
  }
  if ('submitAliasUrl' in cfg) {
    runtimeConfig.submitAliasUrl = cfg.submitAliasUrl ?? null;
  }
}

export function getCommunityAliasesUrl() {
  if (runtimeConfig.communityAliasesUrl !== null) {
    return String(runtimeConfig.communityAliasesUrl || '').trim();
  }
  if (typeof globalThis !== 'undefined' && globalThis.__KRYSS_SPEECH_CONFIG__?.COMMUNITY_ALIASES_URL) {
    return String(globalThis.__KRYSS_SPEECH_CONFIG__.COMMUNITY_ALIASES_URL).trim();
  }
  return String(COMMUNITY_ALIASES_URL || '').trim();
}

export function getSubmitAliasUrl() {
  if (runtimeConfig.submitAliasUrl !== null) {
    return String(runtimeConfig.submitAliasUrl || '').trim();
  }
  if (typeof globalThis !== 'undefined' && globalThis.__KRYSS_SPEECH_CONFIG__?.SUBMIT_ALIAS_URL) {
    return String(globalThis.__KRYSS_SPEECH_CONFIG__.SUBMIT_ALIAS_URL).trim();
  }
  return String(SUBMIT_ALIAS_URL || '').trim();
}

/**
 * Normaliserer råtekst til ein stabil oppslagsnøkkel:
 * små bokstavar, NFC, utan teiknsetting, kollapsa mellomrom og trimma.
 *
 * @param {string} rawText
 * @returns {string}
 */
export function normalizeSpeechPairText(rawText) {
  return String(rawText || '')
    .toLowerCase()
    .normalize('NFC')
    .replace(/[.,!?;:"'«»()[\]{}…\-–—/]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeTaxonGroup(rawGroup) {
  const s = String(rawGroup ?? '8').trim();
  return s || '8';
}

function readJsonStorage(key, fallback) {
  try {
    if (typeof localStorage === 'undefined') return fallback;
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function writeJsonStorage(key, value) {
  try {
    if (typeof localStorage === 'undefined') return false;
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function getOfficialNamesForSpecies(species) {
  if (!species || typeof species !== 'object') return [];
  return [
    species.taxonName,
    species.nameNob,
    species.nameNno,
    species.nynorsk,
    species.norwegian,
    species.scientificName,
    species.latin,
    species.label,
  ]
    .filter(Boolean)
    .map((n) => normalizeSpeechPairText(n))
    .filter(Boolean);
}

function getCanonicalSpeciesName(species) {
  if (!species || typeof species !== 'object') return '';
  return String(
    species.taxonName ||
    species.nameNob ||
    species.norwegian ||
    species.nameNno ||
    species.nynorsk ||
    species.label ||
    ''
  ).trim();
}

function getSpeciesTaxonId(species) {
  if (!species || typeof species !== 'object') return null;
  const tid = species.taxonId ?? species.id ?? null;
  if (tid === null || tid === undefined || String(tid).trim() === '') return null;
  return tid;
}

function isSameSpeciesItem(a, b) {
  if (!a || !b) return false;
  const idA = getSpeciesTaxonId(a);
  const idB = getSpeciesTaxonId(b);
  if (idA !== null && idB !== null && String(idA) === String(idB)) {
    return true;
  }
  const namesA = new Set(getOfficialNamesForSpecies(a));
  const namesB = getOfficialNamesForSpecies(b);
  return namesB.some((n) => namesA.has(n));
}

/**
 * Sjekkar om `rawNormalized` allereie er eit gyldig offisielt artsnamn for ein *annan* art
 * i artslista.
 *
 * @param {string} rawNormalized
 * @param {object} selectedSpecies
 * @param {Array<object>} [speciesList]
 * @returns {boolean}
 */
export function matchesDifferentOfficialSpecies(rawNormalized, selectedSpecies, speciesList = []) {
  if (!rawNormalized || !Array.isArray(speciesList) || speciesList.length === 0) {
    return false;
  }
  for (const entry of speciesList) {
    const rawItem = entry?.raw || entry;
    if (!rawItem || rawItem.erGruppe) continue;
    const officialNames = getOfficialNamesForSpecies(rawItem);
    if (entry?.variants) {
      for (const v of entry.variants) {
        const nv = normalizeSpeechPairText(v);
        if (nv) officialNames.push(nv);
      }
    }
    if (officialNames.includes(rawNormalized)) {
      if (!isSameSpeciesItem(rawItem, selectedSpecies)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Hentar alle lokalt lærte tekstpar.
 *
 * @returns {Array<{ rawNormalized: string, speciesName: string, speciesDisplayName?: string, taxonId: string | number | null, taxonGroup: string, count: number, updatedAt: string }>}
 */
export function getLocalLearnedPairs() {
  const list = readJsonStorage(SPEECH_LEARNING_PAIRS_KEY, []);
  if (!Array.isArray(list)) return [];
  return list.filter((p) => p && typeof p.rawNormalized === 'string' && typeof p.speciesName === 'string');
}

/**
 * Slettar eitt lokalt lært tekstpar basert på råtekst, art og artsgruppe.
 *
 * @param {{ rawNormalized: string, taxonId?: string | number | null, speciesName?: string, taxonGroup?: string }} pair
 * @returns {boolean}
 */
export function deleteLocalLearnedPair(pair) {
  if (!pair?.rawNormalized) return false;
  const targetRaw = normalizeSpeechPairText(pair.rawNormalized);
  const targetGroup = pair.taxonGroup != null ? normalizeTaxonGroup(pair.taxonGroup) : null;
  const targetId = pair.taxonId != null ? String(pair.taxonId) : null;
  const targetName = pair.speciesName ? normalizeSpeechPairText(pair.speciesName) : null;

  const existing = getLocalLearnedPairs();
  const next = existing.filter((p) => {
    if (p.rawNormalized !== targetRaw) return true;
    if (targetGroup !== null && normalizeTaxonGroup(p.taxonGroup) !== targetGroup) return true;
    if (targetId !== null && p.taxonId != null && String(p.taxonId) === targetId) return false;
    if (targetName !== null && normalizeSpeechPairText(p.speciesName) === targetName) return false;
    return targetId === null && targetName === null ? false : true;
  });

  if (next.length === existing.length) return false;
  writeJsonStorage(SPEECH_LEARNING_PAIRS_KEY, next);
  notifyLearningChanged();
  return true;
}

/**
 * Nullstiller alle lokalt lærte tekstpar.
 */
export function clearAllLocalLearnedPairs() {
  writeJsonStorage(SPEECH_LEARNING_PAIRS_KEY, []);
  notifyLearningChanged();
}

function notifyLearningChanged() {
  try {
    if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
      window.dispatchEvent(new CustomEvent('speech-learning:changed'));
    }
  } catch {
    // Ignorer i miljø utan window/CustomEvent
  }
}

/**
 * Les eller set om brukaren vil dela anonyme talerettingar (standard: AV / false).
 *
 * @returns {boolean}
 */
export function isShareCorrectionsEnabled() {
  try {
    if (typeof localStorage === 'undefined') return false;
    return localStorage.getItem(SPEECH_LEARNING_SHARE_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * @param {boolean} enabled
 */
export function setShareCorrectionsEnabled(enabled) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(SPEECH_LEARNING_SHARE_KEY, enabled ? '1' : '0');
    notifyLearningChanged();
  } catch {
    // Ignorer lagringsfeil
  }
}

/**
 * Hentar køa for anonyme talerettingar som ventar på nettsamband.
 *
 * @returns {Array<{ raw: string, species: string, taxonId: string | number | null, taxonGroup: string, model: string }>}
 */
export function getShareOutbox() {
  const list = readJsonStorage(SPEECH_LEARNING_OUTBOX_KEY, []);
  return Array.isArray(list) ? list : [];
}

function enqueueForSharing(entry) {
  const outbox = getShareOutbox();
  const idx = outbox.findIndex(
    (item) =>
      item &&
      item.raw === entry.raw &&
      item.taxonGroup === entry.taxonGroup &&
      String(item.taxonId ?? '') === String(entry.taxonId ?? '') &&
      item.species === entry.species
  );
  if (idx >= 0) {
    outbox[idx] = entry;
  } else {
    outbox.push(entry);
  }
  // Avgrens køa til maks 200 oppføringar for å verna localStorage
  if (outbox.length > 200) {
    outbox.splice(0, outbox.length - 200);
  }
  writeJsonStorage(SPEECH_LEARNING_OUTBOX_KEY, outbox);
}

/**
 * Lagrar eit lært tekstpar (råtekst frå Whisper → vald art) dersom det passerer
 * filtreringsreglane, og legg det i utboks-køa om anonym deling er slått på.
 *
 * @param {{
 *   rawText: string,
 *   species: object,
 *   taxonGroup?: string,
 *   model?: string,
 *   speciesList?: Array<object>,
 *   displayName?: string,
 * }} params
 * @returns {{ saved: boolean, queuedForShare: boolean, reason?: string, pair?: object }}
 */
export function recordLearnedSpeciesPair(params) {
  const { rawText, species, taxonGroup = '8', model = '', speciesList = [], displayName = '' } = params || {};
  if (!species) return { saved: false, queuedForShare: false, reason: 'missing_species' };

  const rawNormalized = normalizeSpeechPairText(rawText);
  if (!rawNormalized || rawNormalized.length < 3) {
    return { saved: false, queuedForShare: false, reason: 'too_short' };
  }

  const officialNames = getOfficialNamesForSpecies(species);
  if (officialNames.includes(rawNormalized)) {
    return { saved: false, queuedForShare: false, reason: 'identical_to_official' };
  }

  const speciesName = getCanonicalSpeciesName(species);
  if (!speciesName) {
    return { saved: false, queuedForShare: false, reason: 'missing_species_name' };
  }

  const taxonId = getSpeciesTaxonId(species);
  const normGroup = normalizeTaxonGroup(taxonGroup ?? species.speciesGroupId ?? '8');
  const resolvedDisplayName = String(
    displayName || species.nameNno || species.nynorsk || speciesName
  ).trim();
  const nowIso = new Date().toISOString();

  const pairs = getLocalLearnedPairs();
  const existingIdx = pairs.findIndex((p) => {
    if (p.rawNormalized !== rawNormalized) return false;
    if (normalizeTaxonGroup(p.taxonGroup) !== normGroup) return false;
    if (taxonId !== null && p.taxonId != null) {
      return String(p.taxonId) === String(taxonId);
    }
    return normalizeSpeechPairText(p.speciesName) === normalizeSpeechPairText(speciesName);
  });

  let savedPair;
  if (existingIdx >= 0) {
    const prev = pairs[existingIdx];
    savedPair = {
      ...prev,
      speciesName,
      speciesDisplayName: resolvedDisplayName,
      taxonId: taxonId ?? prev.taxonId ?? null,
      taxonGroup: normGroup,
      count: (Number(prev.count) || 1) + 1,
      updatedAt: nowIso,
    };
    pairs[existingIdx] = savedPair;
  } else {
    savedPair = {
      rawNormalized,
      speciesName,
      speciesDisplayName: resolvedDisplayName,
      taxonId,
      taxonGroup: normGroup,
      count: 1,
      updatedAt: nowIso,
    };
    pairs.push(savedPair);
  }

  writeJsonStorage(SPEECH_LEARNING_PAIRS_KEY, pairs);
  notifyLearningChanged();

  // Dersom rawNormalized allereie er eit gyldig offisielt artsnamn for ein *annan* art,
  // skal det ikkje sendast til delt/global liste for å unngå å overskriva originalarten.
  const conflictsWithOtherOfficial = matchesDifferentOfficialSpecies(rawNormalized, species, speciesList);
  let queuedForShare = false;
  if (!conflictsWithOtherOfficial && isShareCorrectionsEnabled()) {
    enqueueForSharing({
      raw: rawNormalized,
      species: speciesName,
      taxonId,
      taxonGroup: normGroup,
      model: String(model || 'nb-whisper-base').trim(),
    });
    queuedForShare = true;
    void flushShareOutboxIfOnline();
  }

  return { saved: true, queuedForShare, pair: savedPair };
}

/**
 * Sender køa av anonyme tekstpar i éin samla POST-førespurnad når brukaren er på nett.
 * Tømer køa berre ved HTTP 2xx. Feilar stille utan feilmelding til brukaren.
 *
 * @param {typeof fetch} [fetchImpl]
 * @returns {Promise<{ sent: boolean, count: number }>}
 */
export async function flushShareOutboxIfOnline(fetchImpl = undefined) {
  if (flushInFlight) return flushInFlight;

  const runner = (async () => {
    if (!isShareCorrectionsEnabled()) return { sent: false, count: 0 };
    const url = getSubmitAliasUrl();
    if (!url) return { sent: false, count: 0 };
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { sent: false, count: 0 };
    }

    const outbox = getShareOutbox();
    if (outbox.length === 0) return { sent: false, count: 0 };

    const doFetch = fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!doFetch) return { sent: false, count: 0 };

    try {
      const resp = await doFetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(outbox),
      });
      if (resp && resp.ok) {
        writeJsonStorage(SPEECH_LEARNING_OUTBOX_KEY, []);
        return { sent: true, count: outbox.length };
      }
      return { sent: false, count: 0 };
    } catch {
      return { sent: false, count: 0 };
    }
  })();

  flushInFlight = runner;
  try {
    return await runner;
  } finally {
    flushInFlight = null;
  }
}

/**
 * Normaliserer ein rå respons frå community-aliases.json til ei einsarta liste.
 *
 * @param {unknown} payload
 * @returns {Array<{ rawNormalized: string, speciesName: string, taxonId: string | number | null, taxonGroup: string }>}
 */
export function normalizeCommunityAliasesPayload(payload) {
  const rawList = Array.isArray(payload)
    ? payload
    : (Array.isArray(payload?.aliases) ? payload.aliases : []);
  const out = [];
  for (const entry of rawList) {
    if (!entry || typeof entry !== 'object') continue;
    const rawNormalized = normalizeSpeechPairText(entry.rawNormalized ?? entry.raw ?? '');
    const speciesName = String(entry.speciesName ?? entry.species ?? '').trim();
    if (!rawNormalized || rawNormalized.length < 3 || !speciesName) continue;
    out.push({
      rawNormalized,
      speciesName,
      taxonId: entry.taxonId ?? null,
      taxonGroup: entry.taxonGroup != null && String(entry.taxonGroup).trim() !== ''
        ? normalizeTaxonGroup(entry.taxonGroup)
        : '',
    });
  }
  return out;
}

/**
 * Hentar lokalt cacha felles ordliste (`community-aliases.json`).
 *
 * @returns {Array<{ rawNormalized: string, speciesName: string, taxonId: string | number | null, taxonGroup: string }>}
 */
export function getCachedCommunityAliases() {
  const cached = readJsonStorage(SPEECH_LEARNING_COMMUNITY_CACHE_KEY, null);
  if (!cached || !Array.isArray(cached.aliases)) return [];
  return cached.aliases;
}

/**
 * Hentar `COMMUNITY_ALIASES_URL` maks éin gong per døgn når brukaren er på nett,
 * og lagrar resultatet i lokal cache for offline bruk. Hoppar stille over om URL manglar.
 *
 * @param {{ force?: boolean, fetchImpl?: typeof fetch, nowMs?: number }} [options]
 * @returns {Promise<{ updated: boolean, aliases: Array<object> }>}
 */
export async function syncCommunityAliasesIfNeeded(options = {}) {
  const cached = readJsonStorage(SPEECH_LEARNING_COMMUNITY_CACHE_KEY, null);
  const existingAliases = Array.isArray(cached?.aliases) ? cached.aliases : [];

  const url = getCommunityAliasesUrl();
  if (!url) {
    return { updated: false, aliases: existingAliases };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { updated: false, aliases: existingAliases };
  }

  const nowMs = options.nowMs ?? Date.now();
  const lastFetched = Number(cached?.fetchedAt) || 0;
  if (!options.force && lastFetched > 0 && (nowMs - lastFetched) < COMMUNITY_SYNC_INTERVAL_MS) {
    return { updated: false, aliases: existingAliases };
  }

  const doFetch = options.fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (!doFetch) {
    return { updated: false, aliases: existingAliases };
  }

  try {
    const resp = await doFetch(url, { method: 'GET', cache: 'no-cache' });
    if (!resp || !resp.ok) {
      return { updated: false, aliases: existingAliases };
    }
    const json = await resp.json();
    const aliases = normalizeCommunityAliasesPayload(json);
    writeJsonStorage(SPEECH_LEARNING_COMMUNITY_CACHE_KEY, {
      fetchedAt: nowMs,
      aliases,
    });
    return { updated: true, aliases };
  } catch {
    return { updated: false, aliases: existingAliases };
  }
}

/**
 * Registrerer automatisk synkronisering ved oppstart og når nett kjem tilbake (`online`).
 */
export function initSpeechLearningSync() {
  if (!onlineListenerRegistered && typeof window !== 'undefined') {
    onlineListenerRegistered = true;
    window.addEventListener('online', () => {
      void flushShareOutboxIfOnline();
      void syncCommunityAliasesIfNeeded();
    });
  }
  if (typeof navigator === 'undefined' || navigator.onLine !== false) {
    void flushShareOutboxIfOnline();
    void syncCommunityAliasesIfNeeded();
  }
}

function resolveSpeciesFromPool(entry, speciesListOrTargets, lang = 'nn', taxonGroup = '8') {
  const targetId = entry.taxonId != null ? String(entry.taxonId) : null;
  const targetName = normalizeSpeechPairText(entry.speciesName);

  let matchedItem = null;
  let matchedTarget = null;

  if (Array.isArray(speciesListOrTargets)) {
    for (const cand of speciesListOrTargets) {
      const rawItem = cand?.raw || cand;
      if (!rawItem || rawItem.erGruppe) continue;
      const candId = getSpeciesTaxonId(rawItem);
      if (targetId && candId !== null && String(candId) === targetId) {
        matchedItem = rawItem;
        matchedTarget = cand?.raw ? cand : null;
        break;
      }
      const names = getOfficialNamesForSpecies(rawItem);
      if (names.includes(targetName)) {
        matchedItem = rawItem;
        matchedTarget = cand?.raw ? cand : null;
        break;
      }
    }
  }

  if (!matchedItem) {
    matchedItem = {
      taxonId: entry.taxonId ?? undefined,
      taxonName: entry.speciesName,
      nameNob: entry.speciesName,
      nameNno: entry.speciesDisplayName || entry.speciesName,
      speciesGroupId: taxonGroup,
      source: 'learned',
    };
  }

  const label = matchedTarget?.label
    || (lang === 'nn'
      ? (matchedItem.nameNno || matchedItem.nynorsk || matchedItem.taxonName || entry.speciesDisplayName || entry.speciesName)
      : (matchedItem.nameNob || matchedItem.taxonName || entry.speciesName));

  return {
    item: matchedItem,
    label: String(label || entry.speciesName),
    latin: matchedTarget?.latin || matchedItem.scientificName || matchedItem.latin || '',
    isSubspecies: Boolean(matchedTarget?.isSubspecies || matchedItem.isSub),
  };
}

function candidateDedupeKey(cand) {
  const item = cand?.item;
  const tid = getSpeciesTaxonId(item);
  if (tid !== null) return `id:${tid}`;
  return `name:${normalizeSpeechPairText(cand?.label || getCanonicalSpeciesName(item))}`;
}

/**
 * Kombinerer lokale lærte par (1), felles ordliste (2) og eksisterande artsmatching (3).
 * Eksakt treff på eit offisielt artsnamn blir aldri skjult eller overskrive av lærte par;
 * lokale par for ein annan art blir då lagde til som ekstra forslag.
 *
 * @param {string} transcript
 * @param {object | null} baseMatch
 * @param {Array<object>} speciesListOrTargets
 * @param {{ taxonGroup?: string, lang?: 'nb' | 'nn' }} [options]
 * @returns {object}
 */
export function applyLearnedAliasMatches(transcript, baseMatch, speciesListOrTargets = [], options = {}) {
  const lang = options.lang || 'nn';
  const taxonGroup = normalizeTaxonGroup(options.taxonGroup || '8');
  const rawTranscript = cleanTranscriptText(transcript);
  const rawNormalized = normalizeSpeechPairText(rawTranscript);

  const safeBase = baseMatch && typeof baseMatch === 'object'
    ? baseMatch
    : {
        transcript: rawTranscript,
        normalizedTranscript: rawNormalized,
        topMatch: null,
        candidates: [],
        autoSelect: false,
        requiresConfirmation: false,
        confidence: 0,
        month: null,
      };

  if (!rawNormalized) return safeBase;

  const localMatches = getLocalLearnedPairs()
    .filter((p) => p.rawNormalized === rawNormalized && normalizeTaxonGroup(p.taxonGroup) === taxonGroup)
    .sort((a, b) => {
      const countDiff = (Number(b.count) || 0) - (Number(a.count) || 0);
      if (countDiff !== 0) return countDiff;
      return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
    });

  const communityMatches = getCachedCommunityAliases()
    .filter((a) => a.rawNormalized === rawNormalized && (!a.taxonGroup || normalizeTaxonGroup(a.taxonGroup) === taxonGroup));

  if (localMatches.length === 0 && communityMatches.length === 0) {
    return safeBase;
  }

  const buildCandidate = (entry, source, score) => {
    const resolved = resolveSpeciesFromPool(entry, speciesListOrTargets, lang, taxonGroup);
    return {
      item: resolved.item,
      label: resolved.label,
      latin: resolved.latin,
      isSubspecies: resolved.isSubspecies,
      textScore: score,
      score,
      seasonMultiplier: 1.0,
      seasonStatus: 'in_season',
      seasonCategory: 'year_round',
      locallyConfirmed: source === 'local',
      confidence: Math.round(score * 100),
      matchedVariant: entry.rawNormalized,
      isLearnedAlias: true,
      aliasSource: source,
    };
  };

  const localCands = localMatches.map((m) => buildCandidate(m, 'local', 1.0));
  const communityCands = communityMatches.map((m) => buildCandidate(m, 'community', 0.98));
  const baseCands = Array.isArray(safeBase.candidates) ? safeBase.candidates : [];

  // Sjekk om råteksten allereie er eit eksakt offisielt artsnamn i lista
  const exactOfficialCand = baseCands.find((c) => {
    if (!c?.item) return false;
    const names = getOfficialNamesForSpecies(c.item);
    return names.includes(rawNormalized) || (c.textScore >= 0.99 && normalizeSpeechPairText(c.matchedVariant) === rawNormalized);
  });

  const merged = [];
  const seen = new Set();
  const pushUnique = (cand) => {
    if (!cand) return;
    const key = candidateDedupeKey(cand);
    if (seen.has(key)) return;
    seen.add(key);
    merged.push(cand);
  };

  if (exactOfficialCand) {
    // Eksakt offisielt treff skal alltid vera #1; lokale lærte par kjem som ekstra forslag rett etter
    pushUnique(exactOfficialCand);
    for (const c of localCands) pushUnique({ ...c, score: Math.min(c.score, 0.96), confidence: 96 });
    for (const c of communityCands) pushUnique({ ...c, score: Math.min(c.score, 0.94), confidence: 94 });
    for (const c of baseCands) pushUnique(c);
  } else {
    // Prioritert rekkjefølgje: 1. Lokale lærte par -> 2. Felles ordliste -> 3. Eksakt/fuzzy artsliste
    for (const c of localCands) pushUnique(c);
    for (const c of communityCands) pushUnique(c);
    for (const c of baseCands) pushUnique(c);
  }

  const topMatch = merged[0] || null;
  const requiresConfirmation = Boolean(
    exactOfficialCand && localCands.some((c) => candidateDedupeKey(c) !== candidateDedupeKey(exactOfficialCand))
      ? true
      : safeBase.requiresConfirmation && !topMatch?.isLearnedAlias
  );

  const autoSelect = Boolean(
    topMatch &&
    !requiresConfirmation &&
    (topMatch.isLearnedAlias
      ? (merged.length === 1 || (topMatch.score - (merged[1]?.score ?? 0)) >= 0.02 || topMatch.aliasSource === 'local')
      : safeBase.autoSelect)
  );

  return {
    ...safeBase,
    transcript: safeBase.transcript || rawTranscript,
    normalizedTranscript: safeBase.normalizedTranscript || rawNormalized,
    topMatch,
    candidates: merged.slice(0, 6),
    autoSelect,
    requiresConfirmation,
    confidence: topMatch ? topMatch.confidence : 0,
  };
}
