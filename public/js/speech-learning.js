/**
 * speech-learning.js — Sjølvlærande tekstpar for lokal taleattkjenning (råtekst → vald art).
 *
 * Lagrar dialekt- og uttalefeil lokalt i nettlesaren (100 % offline-først, null KI-tokens),
 * prioriterer lokale lærte par før eksakt/fuzzy-matching, og tilbyr valfri (opt-in)
 * synkronisering mellom brukaren sine eigne einingar via eksisterande Kryss/AO-innlogging,
 * i tillegg til manuell nedlasting og import av ordlista.
 */

import { cleanTranscriptText } from './tale-matcher.js';
import {
  OVERFORING_API,
  KONTOKONTEKST_ENDRET,
  kontoKontekst,
  sammeKontoKontekst,
  lesOverforingssesjon,
  lagreOverforingssesjon,
} from './arbeidsliste-sesjon.js';

export const SPEECH_LEARNING_PAIRS_KEY = 'kryss_speech_pairs_v1';
export const SPEECH_LEARNING_COMMUNITY_CACHE_KEY = 'kryss_community_aliases_v1';
export const SPEECH_SYNC_ENABLED_KEY = 'kryss_speech_sync_enabled_v1';
export const SPEECH_SYNC_QUEUE_KEY = 'kryss_speech_sync_queue_v1';
export const SPEECH_SYNC_META_KEY = 'kryss_speech_sync_meta_v1';

export const SPEECH_SYNC_API = '/api/tale-tekstpar';
export const COMMUNITY_SYNC_INTERVAL_MS = 24 * 60 * 60 * 1000; // Maks éin gong per døgn
export const SPEECH_SYNC_STARTUP_INTERVAL_MS = 15 * 60 * 1000; // Lettvekts ETag-sjekk ved oppstart
export const SPEECH_TOMBSTONE_TTL_MS = 180 * 24 * 60 * 60 * 1000; // 180 dagar
export const MAX_SPEECH_PAIR_FIELD_LENGTH = 100;
export const MAX_SPEECH_PAIRS_LOCAL = 3000;
export const MAX_SPEECH_IMPORT_BYTES = 256 * 1024; // 256 KB
const PUSH_BATCH_SIZE = 500;

// Konfigurasjonskonstant for valfri felles ordliste (tom = deaktivert/hopp stille over)
export const COMMUNITY_ALIASES_URL = '';

// Avvis HTML-teikn og kontrollteikn (C0, DEL, C1, bidi/zero-width)
const FORBIDDEN_CHARS_RE = /[<>]|[\x00-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/;
const TAXON_GROUP_RE = /^[A-Za-z0-9_-]{1,16}$/;
const TAXON_ID_RE = /^[A-Za-z0-9_-]{1,32}$/;

let runtimeConfig = {
  communityAliasesUrl: null,
  syncApiBase: null,
};

let onlineListenerRegistered = false;
let syncInFlight = null;

/**
 * Overstyrer endepunkt i køyretid eller testar.
 *
 * @param {{ communityAliasesUrl?: string | null, syncApiBase?: string | null }} [cfg]
 */
export function configureSpeechLearning(cfg = {}) {
  if ('communityAliasesUrl' in cfg) {
    runtimeConfig.communityAliasesUrl = cfg.communityAliasesUrl ?? null;
  }
  if ('syncApiBase' in cfg) {
    runtimeConfig.syncApiBase = cfg.syncApiBase ?? null;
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

export function getSpeechSyncApiBase() {
  if (runtimeConfig.syncApiBase !== null) {
    return String(runtimeConfig.syncApiBase || '').trim() || SPEECH_SYNC_API;
  }
  return SPEECH_SYNC_API;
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

function normalizeTargetText(text) {
  return String(text || '')
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeTaxonGroup(rawGroup) {
  const s = String(rawGroup ?? '8').trim();
  if (!s) return '8';
  return TAXON_GROUP_RE.test(s) ? s : '8';
}

function normalizeTaxonId(rawId) {
  if (rawId === null || rawId === undefined || rawId === '') return null;
  const s = String(rawId).trim();
  if (!s || !TAXON_ID_RE.test(s)) return null;
  return s;
}

function parseTimestampMs(val) {
  if (val === null || val === undefined || val === '') return 0;
  if (typeof val === 'number') {
    if (!Number.isFinite(val) || val <= 0) return 0;
    return val > 1e12 ? Math.round(val) : Math.round(val * 1000);
  }
  const ms = Date.parse(String(val));
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
}

function toIsoStringOrNull(val) {
  const ms = parseTimestampMs(val);
  return ms > 0 ? new Date(ms).toISOString() : null;
}

function recordKey(rawNormalized, taxonGroup) {
  return `${normalizeSpeechPairText(rawNormalized)}::${normalizeTaxonGroup(taxonGroup)}`;
}

function sortPairsAlphabetically(list) {
  return [...list].sort((a, b) => {
    const rawCmp = String(a.rawNormalized || '').localeCompare(String(b.rawNormalized || ''), 'nb', { sensitivity: 'base' });
    if (rawCmp !== 0) return rawCmp;
    const grpCmp = String(a.taxonGroup || '8').localeCompare(String(b.taxonGroup || '8'));
    if (grpCmp !== 0) return grpCmp;
    return String(a.speciesName || '').localeCompare(String(b.speciesName || ''), 'nb', { sensitivity: 'base' });
  });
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

function removeStorageKey(key) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(key);
  } catch {
    // Ignorer
  }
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
 * Validerer og normaliserer eitt tekstpar etter dei same reglane som serveren.
 *
 * @param {object} entry
 * @param {{ nowMs?: number }} [options]
 * @returns {{ ok: true, pair: object } | { ok: false, errorCode: string }}
 */
export function validateAndNormalizeSpeechPair(entry, { nowMs = Date.now() } = {}) {
  if (!entry || typeof entry !== 'object') {
    return { ok: false, errorCode: 'invalid_pair' };
  }

  const rawSource = entry.rawNormalized ?? entry.raw ?? '';
  if (typeof rawSource !== 'string') {
    return { ok: false, errorCode: 'invalid_pair' };
  }
  if (FORBIDDEN_CHARS_RE.test(rawSource)) {
    return { ok: false, errorCode: 'invalid_characters' };
  }
  const rawNormalized = normalizeSpeechPairText(rawSource);
  if (!rawNormalized) {
    return { ok: false, errorCode: 'empty_field' };
  }
  if (rawNormalized.length > MAX_SPEECH_PAIR_FIELD_LENGTH) {
    return { ok: false, errorCode: 'field_too_long' };
  }

  const deletedAt = toIsoStringOrNull(entry.deletedAt);
  const rawSpecies = entry.speciesName ?? entry.species ?? '';
  if (typeof rawSpecies !== 'string' && !(deletedAt && (rawSpecies === null || rawSpecies === undefined))) {
    return { ok: false, errorCode: 'invalid_pair' };
  }
  const speciesStr = String(rawSpecies || '');
  if (FORBIDDEN_CHARS_RE.test(speciesStr)) {
    return { ok: false, errorCode: 'invalid_characters' };
  }
  const speciesName = normalizeTargetText(speciesStr);
  if (!deletedAt && !speciesName) {
    return { ok: false, errorCode: 'empty_field' };
  }
  if (speciesName.length > MAX_SPEECH_PAIR_FIELD_LENGTH) {
    return { ok: false, errorCode: 'field_too_long' };
  }

  const rawDisplay = entry.speciesDisplayName ?? '';
  if (rawDisplay !== null && rawDisplay !== undefined && typeof rawDisplay !== 'string') {
    return { ok: false, errorCode: 'invalid_pair' };
  }
  const displayStr = String(rawDisplay || '');
  if (FORBIDDEN_CHARS_RE.test(displayStr)) {
    return { ok: false, errorCode: 'invalid_characters' };
  }
  const speciesDisplayName = normalizeTargetText(displayStr) || speciesName;
  if (speciesDisplayName.length > MAX_SPEECH_PAIR_FIELD_LENGTH) {
    return { ok: false, errorCode: 'field_too_long' };
  }

  if (!deletedAt && normalizeSpeechPairText(speciesName) === rawNormalized) {
    return { ok: false, errorCode: 'identical_source_target' };
  }

  const taxonGroup = normalizeTaxonGroup(entry.taxonGroup ?? '8');
  const taxonId = normalizeTaxonId(entry.taxonId);
  const rawCount = Number(entry.count);
  const count = Number.isFinite(rawCount) && rawCount >= 1 ? Math.min(Math.floor(rawCount), 100000) : 1;

  const updatedMs = parseTimestampMs(entry.updatedAt);
  const deletedMs = parseTimestampMs(deletedAt);
  const effectiveMs = Math.max(updatedMs, deletedMs) || nowMs;

  return {
    ok: true,
    pair: {
      rawNormalized,
      speciesName,
      speciesDisplayName,
      taxonId,
      taxonGroup,
      count,
      updatedAt: new Date(effectiveMs).toISOString(),
      deletedAt: deletedMs > 0 ? new Date(deletedMs).toISOString() : null,
    },
  };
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
  return normalizeTargetText(
    species.taxonName ||
    species.nameNob ||
    species.norwegian ||
    species.nameNno ||
    species.nynorsk ||
    species.label ||
    ''
  );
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

function pruneOldTombstones(records, nowMs = Date.now()) {
  const cutoff = nowMs - SPEECH_TOMBSTONE_TTL_MS;
  return records.filter((rec) => {
    if (!rec || typeof rec.rawNormalized !== 'string') return false;
    if (!rec.deletedAt) return typeof rec.speciesName === 'string' && rec.speciesName.trim().length > 0;
    const deletedMs = parseTimestampMs(rec.deletedAt);
    return deletedMs > cutoff;
  });
}

/**
 * Hentar alle lokale rader inkludert tombstones (for synkronisering).
 *
 * @param {{ nowMs?: number }} [options]
 * @returns {Array<object>}
 */
export function getAllLocalSpeechRecords({ nowMs = Date.now() } = {}) {
  const list = readJsonStorage(SPEECH_LEARNING_PAIRS_KEY, []);
  if (!Array.isArray(list)) return [];
  return pruneOldTombstones(list, nowMs);
}

/**
 * Hentar alle aktive lokalt lærte tekstpar (skjuler tombstones), sortert alfabetisk.
 *
 * @returns {Array<{ rawNormalized: string, speciesName: string, speciesDisplayName?: string, taxonId: string | number | null, taxonGroup: string, count: number, updatedAt: string, deletedAt?: string | null }>}
 */
export function getLocalLearnedPairs() {
  const active = getAllLocalSpeechRecords().filter(
    (p) => !p.deletedAt && typeof p.speciesName === 'string' && p.speciesName.trim().length > 0
  );
  return sortPairsAlphabetically(active);
}

/**
 * Slår saman lokale og eksterne tekstpar med siste-endring-vinn og tombstone-støtte.
 *
 * @param {Array<object>} localRecords
 * @param {Array<object>} remoteRecords
 * @param {{ nowMs?: number }} [options]
 * @returns {Array<object>}
 */
export function mergeSpeechPairRecords(localRecords = [], remoteRecords = [], { nowMs = Date.now() } = {}) {
  const byKey = new Map();

  const applyRecord = (rawRec, preferOnTie) => {
    const checked = validateAndNormalizeSpeechPair(rawRec, { nowMs });
    if (!checked.ok) return;
    const rec = checked.pair;
    const key = recordKey(rec.rawNormalized, rec.taxonGroup);
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, rec);
      return;
    }
    const existTs = Math.max(parseTimestampMs(existing.updatedAt), parseTimestampMs(existing.deletedAt));
    const incTs = Math.max(parseTimestampMs(rec.updatedAt), parseTimestampMs(rec.deletedAt));
    if (incTs > existTs) {
      byKey.set(key, rec);
    } else if (incTs === existTs) {
      const existDeleted = Boolean(existing.deletedAt);
      const incDeleted = Boolean(rec.deletedAt);
      if (incDeleted && !existDeleted) {
        byKey.set(key, rec);
      } else if (incDeleted === existDeleted && preferOnTie) {
        byKey.set(key, rec);
      }
    }
  };

  for (const r of Array.isArray(localRecords) ? localRecords : []) {
    applyRecord(r, false);
  }
  for (const r of Array.isArray(remoteRecords) ? remoteRecords : []) {
    applyRecord(r, true);
  }

  return sortPairsAlphabetically(pruneOldTombstones(Array.from(byKey.values()), nowMs));
}

function saveAllLocalSpeechRecords(records) {
  const cleaned = sortPairsAlphabetically(pruneOldTombstones(records));
  writeJsonStorage(SPEECH_LEARNING_PAIRS_KEY, cleaned);
}

// --- Opt-in synkroniseringsinnstilling og kø ---

/**
 * Les om opt-in synkronisering mellom brukaren sine einingar er slått på (av som standard).
 *
 * @returns {boolean}
 */
export function isSpeechSyncEnabled() {
  try {
    if (typeof localStorage === 'undefined') return false;
    return localStorage.getItem(SPEECH_SYNC_ENABLED_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Slår opt-in synkronisering på eller av.
 *
 * @param {boolean} enabled
 */
export function setSpeechSyncEnabled(enabled) {
  try {
    if (typeof localStorage === 'undefined') return;
    const wasEnabled = localStorage.getItem(SPEECH_SYNC_ENABLED_KEY) === '1';
    localStorage.setItem(SPEECH_SYNC_ENABLED_KEY, enabled ? '1' : '0');
    // Når brukaren slår synkronisering på att, tvingar me ei full tovegs-avstemming
    // på neste synk slik at par som vart lærte medan synk var av òg blir sende opp.
    if (!wasEnabled && enabled) {
      updateSpeechSyncMeta({ lastSyncAt: null, etag: null, lastServerTime: null });
      return;
    }
    notifyLearningChanged();
  } catch {
    // Ignorer lagringsfeil
  }
}

/**
 * Hentar metadata om siste synkronisering (tidspunkt, ETag, eventuelle feil).
 *
 * @returns {{ lastSyncAt: string | null, lastSyncMs: number, etag: string | null, lastServerTime: string | null, lastError: string, lastErrorCode: string, needsAuth: boolean }}
 */
export function getSpeechSyncMeta() {
  const raw = readJsonStorage(SPEECH_SYNC_META_KEY, null);
  return {
    lastSyncAt: typeof raw?.lastSyncAt === 'string' ? raw.lastSyncAt : null,
    lastSyncMs: Number(raw?.lastSyncMs) || 0,
    etag: typeof raw?.etag === 'string' ? raw.etag : null,
    lastServerTime: typeof raw?.lastServerTime === 'string' ? raw.lastServerTime : null,
    lastError: typeof raw?.lastError === 'string' ? raw.lastError : '',
    lastErrorCode: typeof raw?.lastErrorCode === 'string' ? raw.lastErrorCode : '',
    needsAuth: Boolean(raw?.needsAuth),
  };
}

function updateSpeechSyncMeta(patch) {
  const next = { ...getSpeechSyncMeta(), ...patch };
  writeJsonStorage(SPEECH_SYNC_META_KEY, next);
  notifyLearningChanged();
  return next;
}

export function resetSpeechSyncMeta() {
  removeStorageKey(SPEECH_SYNC_META_KEY);
  notifyLearningChanged();
}

/**
 * Hentar lokal kø av usende endringar/tombstones (for retry når eininga er offline).
 *
 * @returns {Array<object>}
 */
export function getSpeechSyncQueue() {
  const list = readJsonStorage(SPEECH_SYNC_QUEUE_KEY, []);
  return Array.isArray(list) ? list : [];
}

function writeSpeechSyncQueue(queue) {
  writeJsonStorage(SPEECH_SYNC_QUEUE_KEY, queue);
}

function enqueueSpeechSyncChanges(changes) {
  if (!Array.isArray(changes) || changes.length === 0) return;
  const merged = mergeSpeechPairRecords(getSpeechSyncQueue(), changes);
  writeSpeechSyncQueue(merged.slice(0, MAX_SPEECH_PAIRS_LOCAL));
}

function queueAndPushIfSyncEnabled(records) {
  if (!isSpeechSyncEnabled()) return false;
  enqueueSpeechSyncChanges(records);
  void pushPendingSpeechChanges();
  return true;
}

/**
 * Slettar eitt lokalt lært tekstpar (lagar tombstone slik at slettinga blir spegla
 * til andre einingar ved synkronisering).
 *
 * @param {{ rawNormalized: string, taxonId?: string | number | null, speciesName?: string, taxonGroup?: string }} pair
 * @param {{ nowMs?: number }} [options]
 * @returns {boolean}
 */
export function deleteLocalLearnedPair(pair, { nowMs = Date.now() } = {}) {
  if (!pair?.rawNormalized) return false;
  const targetRaw = normalizeSpeechPairText(pair.rawNormalized);
  const targetGroup = pair.taxonGroup != null ? normalizeTaxonGroup(pair.taxonGroup) : null;
  const targetId = pair.taxonId != null ? String(pair.taxonId) : null;
  const targetName = pair.speciesName ? normalizeSpeechPairText(pair.speciesName) : null;

  const existing = getAllLocalSpeechRecords({ nowMs });
  const nowIso = new Date(nowMs).toISOString();
  const tombstones = [];
  let changed = false;

  const next = existing.map((p) => {
    if (p.deletedAt) return p;
    if (p.rawNormalized !== targetRaw) return p;
    if (targetGroup !== null && normalizeTaxonGroup(p.taxonGroup) !== targetGroup) return p;

    let matches = false;
    if (targetId !== null && p.taxonId != null && String(p.taxonId) === targetId) {
      matches = true;
    } else if (targetName !== null && normalizeSpeechPairText(p.speciesName) === targetName) {
      matches = true;
    } else if (targetId === null && targetName === null) {
      matches = true;
    }

    if (!matches) return p;
    changed = true;
    const tomb = {
      ...p,
      taxonGroup: normalizeTaxonGroup(p.taxonGroup),
      updatedAt: nowIso,
      deletedAt: nowIso,
    };
    tombstones.push(tomb);
    return tomb;
  });

  if (!changed) return false;
  saveAllLocalSpeechRecords(next);
  notifyLearningChanged();
  if (tombstones.length > 0) {
    queueAndPushIfSyncEnabled(tombstones);
  }
  return true;
}

/**
 * Nullstiller alle lokalt lærte tekstpar på denne eininga (rører ikkje serveren).
 */
export function clearAllLocalLearnedPairs() {
  writeJsonStorage(SPEECH_LEARNING_PAIRS_KEY, []);
  writeSpeechSyncQueue([]);
  updateSpeechSyncMeta({ etag: null, lastServerTime: null });
  notifyLearningChanged();
}

/**
 * Lagrar eit lært tekstpar (råtekst frå Whisper → vald art) dersom det passerer
 * filtreringsreglane, og pushar umiddelbart til serveren (med offline-kø) dersom
 * synkronisering mellom einingar er slått på.
 *
 * @param {{
 *   rawText: string,
 *   species: object,
 *   taxonGroup?: string,
 *   model?: string,
 *   speciesList?: Array<object>,
 *   displayName?: string,
 *   nowMs?: number,
 * }} params
 * @returns {{ saved: boolean, queuedForSync: boolean, reason?: string, pair?: object }}
 */
export function recordLearnedSpeciesPair(params) {
  const { rawText, species, taxonGroup = '8', displayName = '', nowMs = Date.now() } = params || {};
  if (!species) return { saved: false, queuedForSync: false, reason: 'missing_species' };

  if (typeof rawText !== 'string' || FORBIDDEN_CHARS_RE.test(rawText)) {
    return { saved: false, queuedForSync: false, reason: 'invalid_characters' };
  }

  const rawNormalized = normalizeSpeechPairText(rawText);
  if (!rawNormalized || rawNormalized.length < 3) {
    return { saved: false, queuedForSync: false, reason: 'too_short' };
  }
  if (rawNormalized.length > MAX_SPEECH_PAIR_FIELD_LENGTH) {
    return { saved: false, queuedForSync: false, reason: 'field_too_long' };
  }

  const officialNames = getOfficialNamesForSpecies(species);
  if (officialNames.includes(rawNormalized)) {
    return { saved: false, queuedForSync: false, reason: 'identical_to_official' };
  }

  const speciesName = getCanonicalSpeciesName(species);
  if (!speciesName || FORBIDDEN_CHARS_RE.test(speciesName)) {
    return { saved: false, queuedForSync: false, reason: 'missing_species_name' };
  }
  if (speciesName.length > MAX_SPEECH_PAIR_FIELD_LENGTH) {
    return { saved: false, queuedForSync: false, reason: 'field_too_long' };
  }

  const taxonId = normalizeTaxonId(getSpeciesTaxonId(species));
  const normGroup = normalizeTaxonGroup(taxonGroup ?? species.speciesGroupId ?? '8');
  const resolvedDisplayName = normalizeTargetText(
    displayName || species.nameNno || species.nynorsk || speciesName
  ).slice(0, MAX_SPEECH_PAIR_FIELD_LENGTH);
  const nowIso = new Date(nowMs).toISOString();

  const records = getAllLocalSpeechRecords({ nowMs });
  const key = recordKey(rawNormalized, normGroup);
  const existingIdx = records.findIndex(
    (p) => recordKey(p.rawNormalized, p.taxonGroup) === key
  );

  let savedPair;
  if (existingIdx >= 0) {
    const prev = records[existingIdx];
    const sameTarget = !prev.deletedAt && (
      (taxonId !== null && prev.taxonId != null && String(prev.taxonId) === String(taxonId)) ||
      normalizeSpeechPairText(prev.speciesName) === normalizeSpeechPairText(speciesName)
    );
    savedPair = {
      rawNormalized,
      speciesName,
      speciesDisplayName: resolvedDisplayName || speciesName,
      taxonId: taxonId ?? (sameTarget ? normalizeTaxonId(prev.taxonId) : null),
      taxonGroup: normGroup,
      count: sameTarget ? (Number(prev.count) || 1) + 1 : 1,
      updatedAt: nowIso,
      deletedAt: null,
    };
    records[existingIdx] = savedPair;
  } else {
    const activeCount = records.filter((p) => !p.deletedAt).length;
    if (activeCount >= MAX_SPEECH_PAIRS_LOCAL) {
      return { saved: false, queuedForSync: false, reason: 'quota_exceeded' };
    }
    savedPair = {
      rawNormalized,
      speciesName,
      speciesDisplayName: resolvedDisplayName || speciesName,
      taxonId,
      taxonGroup: normGroup,
      count: 1,
      updatedAt: nowIso,
      deletedAt: null,
    };
    records.push(savedPair);
  }

  saveAllLocalSpeechRecords(records);
  notifyLearningChanged();

  const queuedForSync = queueAndPushIfSyncEnabled([savedPair]);
  return { saved: true, queuedForSync, pair: savedPair };
}

// --- Eksport og import (JSON-fil) ---

/**
 * Byggjer eit strukturert JSON-objekt for nedlasting av aktive tale-tekstpar.
 *
 * @param {{ nowMs?: number }} [options]
 * @returns {{ schemaVersion: number, type: string, exportedAt: string, pairs: Array<object> }}
 */
export function buildSpeechPairsExportPayload({ nowMs = Date.now() } = {}) {
  const pairs = getLocalLearnedPairs().map((p) => ({
    rawNormalized: p.rawNormalized,
    speciesName: p.speciesName,
    speciesDisplayName: p.speciesDisplayName || p.speciesName,
    taxonId: p.taxonId ?? null,
    taxonGroup: normalizeTaxonGroup(p.taxonGroup),
    count: Number(p.count) || 1,
    updatedAt: p.updatedAt || new Date(nowMs).toISOString(),
  }));
  return {
    schemaVersion: 1,
    type: 'kryss_speech_pairs',
    exportedAt: new Date(nowMs).toISOString(),
    pairs,
  };
}

/**
 * Returnerer pent formatert JSON-streng klar for nedlasting.
 *
 * @param {{ nowMs?: number }} [options]
 * @returns {string}
 */
export function exportSpeechPairsJson(options = {}) {
  return JSON.stringify(buildSpeechPairsExportPayload(options), null, 2);
}

/**
 * Importerer og validerer tale-tekstpar frå JSON-tekst (støttar både `{ pairs: [...] }`
 * og rein liste `[...]`). Flettar trygt inn i eksisterande lokale par og pushar
 * endringar til serveren dersom synkronisering er slått på.
 *
 * @param {string} jsonText
 * @param {{ nowMs?: number }} [options]
 * @returns {{ ok: boolean, imported: number, updated: number, skipped: number, totalActive: number, errorCode?: string }}
 */
export function importSpeechPairsFromText(jsonText, { nowMs = Date.now() } = {}) {
  if (typeof jsonText !== 'string' || !jsonText.trim()) {
    return { ok: false, imported: 0, updated: 0, skipped: 0, totalActive: getLocalLearnedPairs().length, errorCode: 'empty_file' };
  }
  const byteLen = typeof TextEncoder !== 'undefined'
    ? new TextEncoder().encode(jsonText).length
    : jsonText.length;
  if (byteLen > MAX_SPEECH_IMPORT_BYTES) {
    return { ok: false, imported: 0, updated: 0, skipped: 0, totalActive: getLocalLearnedPairs().length, errorCode: 'file_too_large' };
  }

  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return { ok: false, imported: 0, updated: 0, skipped: 0, totalActive: getLocalLearnedPairs().length, errorCode: 'invalid_json' };
  }

  const rawList = Array.isArray(parsed)
    ? parsed
    : (Array.isArray(parsed?.pairs) ? parsed.pairs : null);
  if (!rawList) {
    return { ok: false, imported: 0, updated: 0, skipped: 0, totalActive: getLocalLearnedPairs().length, errorCode: 'invalid_format' };
  }

  const existingRecords = getAllLocalSpeechRecords({ nowMs });
  const byKey = new Map();
  for (const r of existingRecords) {
    byKey.set(recordKey(r.rawNormalized, r.taxonGroup), r);
  }

  // Dedupliser case-insensitivt i importfila (siste gyldige oppføring vinn)
  const importDedup = new Map();
  let skipped = 0;
  for (const item of rawList) {
    if (!item || typeof item !== 'object' || item.deletedAt) {
      skipped += 1;
      continue;
    }
    const checked = validateAndNormalizeSpeechPair(
      { ...item, deletedAt: null },
      { nowMs }
    );
    if (!checked.ok) {
      skipped += 1;
      continue;
    }
    const pair = checked.pair;
    const key = recordKey(pair.rawNormalized, pair.taxonGroup);
    const prevImp = importDedup.get(key);
    if (!prevImp || parseTimestampMs(pair.updatedAt) >= parseTimestampMs(prevImp.updatedAt)) {
      importDedup.set(key, pair);
    }
  }

  if (importDedup.size === 0) {
    return {
      ok: false,
      imported: 0,
      updated: 0,
      skipped,
      totalActive: getLocalLearnedPairs().length,
      errorCode: 'no_valid_pairs',
    };
  }

  let activeCount = existingRecords.filter((p) => !p.deletedAt).length;
  let imported = 0;
  let updated = 0;
  const changedForSync = [];
  const nowIso = new Date(nowMs).toISOString();

  for (const [key, pair] of importDedup.entries()) {
    const existing = byKey.get(key);
    if (existing && !existing.deletedAt) {
      const changedTarget =
        existing.speciesName !== pair.speciesName ||
        (existing.speciesDisplayName || existing.speciesName) !== pair.speciesDisplayName ||
        String(existing.taxonId ?? '') !== String(pair.taxonId ?? '');
      if (changedTarget || parseTimestampMs(pair.updatedAt) > parseTimestampMs(existing.updatedAt)) {
        const nextPair = {
          ...pair,
          count: Math.max(Number(existing.count) || 1, Number(pair.count) || 1),
          updatedAt: parseTimestampMs(pair.updatedAt) > parseTimestampMs(existing.updatedAt)
            ? pair.updatedAt
            : nowIso,
          deletedAt: null,
        };
        byKey.set(key, nextPair);
        changedForSync.push(nextPair);
        updated += 1;
      } else {
        skipped += 1;
      }
    } else {
      if (activeCount >= MAX_SPEECH_PAIRS_LOCAL) {
        skipped += 1;
        continue;
      }
      // Dersom oppføringa var ein eldre tombstone lokalt, sørg for at importen er nyare
      const existTs = existing ? Math.max(parseTimestampMs(existing.updatedAt), parseTimestampMs(existing.deletedAt)) : 0;
      const impTs = parseTimestampMs(pair.updatedAt);
      const nextPair = {
        ...pair,
        updatedAt: impTs > existTs ? pair.updatedAt : new Date(Math.max(nowMs, existTs + 1)).toISOString(),
        deletedAt: null,
      };
      byKey.set(key, nextPair);
      changedForSync.push(nextPair);
      activeCount += 1;
      imported += 1;
    }
  }

  saveAllLocalSpeechRecords(Array.from(byKey.values()));
  notifyLearningChanged();

  if (changedForSync.length > 0) {
    queueAndPushIfSyncEnabled(changedForSync);
  }

  return {
    ok: true,
    imported,
    updated,
    skipped,
    totalActive: getLocalLearnedPairs().length,
  };
}

// --- Autentisering og server-synkronisering ---

function readStoredAoTokens() {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = JSON.parse(localStorage.getItem('ao_tokens') || 'null');
    return raw && typeof raw === 'object' ? raw : null;
  } catch {
    return null;
  }
}

/**
 * Sjekkar om brukaren har aktiv Kryss-innlogging (enten overføringssesjon eller AO-tokens).
 *
 * @returns {{ hasSyncSession: boolean, hasAoLogin: boolean, username: string, session: object | null }}
 */
export function getSpeechSyncAuthStatus() {
  const session = lesOverforingssesjon();
  const konto = kontoKontekst();
  const tokens = readStoredAoTokens();
  const hasAoLogin = Boolean(
    session ||
    (tokens && ((tokens.loginToken && tokens.authCookie) || (tokens.ao3Cookies && tokens.ao3UserId)))
  );
  return {
    hasSyncSession: Boolean(session),
    hasAoLogin,
    username: konto.brukernavn || '',
    session,
  };
}

/**
 * Sikrar at me har ein gyldig Bearer-sesjon (`arbeidsliste_sesjon_v1`).
 * Prøver først eksisterande overføringssesjon, deretter stille fornying frå aktiv AO2-sesjon.
 *
 * @param {{ fetchImpl?: typeof fetch }} [options]
 * @returns {Promise<object | null>}
 */
export async function ensureSpeechSyncSession({ fetchImpl = undefined } = {}) {
  const existing = lesOverforingssesjon();
  if (existing?.token) return existing;

  const tokens = readStoredAoTokens();
  const hasAo3 = Boolean(tokens?.ao3Cookies && typeof tokens.ao3Cookies === 'object');
  const hasAo2 = Boolean(tokens?.loginToken && tokens?.authCookie);
  if (!hasAo3 && !hasAo2) return null;

  const doFetch = fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (!doFetch) return null;

  const konto = kontoKontekst();
  const payload = {};
  if (hasAo3) payload.ao3Cookies = tokens.ao3Cookies;
  if (hasAo2) {
    payload.loginToken = tokens.loginToken;
    payload.authCookie = tokens.authCookie;
  }
  try {
    const resp = await doFetch(`${getSpeechSyncApiBase()}/sesjon`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      cache: 'no-store',
    });
    if (!resp || !resp.ok) return null;
    const data = await resp.json().catch(() => null);
    if (!data?.sesjon || !sammeKontoKontekst(konto)) return null;
    if (data.refreshedAo3Cookies || data.refreshedAuthCookie || data.refreshedLoginToken) {
      const updatedTokens = { ...tokens };
      if (data.refreshedAo3Cookies && typeof data.refreshedAo3Cookies === 'object') {
        updatedTokens.ao3Cookies = { ...(tokens.ao3Cookies || {}), ...data.refreshedAo3Cookies };
      }
      if (data.refreshedAuthCookie) updatedTokens.authCookie = data.refreshedAuthCookie;
      if (data.refreshedLoginToken) updatedTokens.loginToken = data.refreshedLoginToken;
      writeJsonStorage('ao_tokens', updatedTokens);
    }
    if (!lagreOverforingssesjon(data.sesjon, konto)) return null;
    return lesOverforingssesjon();
  } catch {
    return null;
  }
}

/**
 * Stadfestar AO-kontoen med passord via `/api/arbeidsliste-overforing/innlogging`
 * (same innloggingsveg som listeoverføring mellom einingar).
 *
 * @param {string} username
 * @param {string} password
 * @param {{ fetchImpl?: typeof fetch }} [options]
 * @returns {Promise<{ ok: boolean, sesjon?: object, error?: string, errorCode?: string }>}
 */
export async function confirmAoAccountForSpeechSync(username, password, { fetchImpl = undefined } = {}) {
  const cleanUser = String(username || '').trim();
  const cleanPass = String(password || '');
  if (!cleanUser || !cleanPass) {
    return { ok: false, errorCode: 'credentials_required' };
  }
  const doFetch = fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (!doFetch) return { ok: false, errorCode: 'network_error' };

  const konto = kontoKontekst();
  try {
    const resp = await doFetch(`${OVERFORING_API}/innlogging`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: cleanUser, password: cleanPass }),
      cache: 'no-store',
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.sesjon) {
      return {
        ok: false,
        error: data?.error || '',
        errorCode: data?.errorCode || 'account_verify_failed',
      };
    }
    if (!konto.brukernavn && typeof localStorage !== 'undefined') {
      localStorage.setItem('ao_username', cleanUser);
    }
    const oppdatertKonto = kontoKontekst();
    if (!lagreOverforingssesjon(data.sesjon, oppdatertKonto)) {
      return { ok: false, errorCode: 'context_changed' };
    }
    updateSpeechSyncMeta({ needsAuth: false, lastError: '', lastErrorCode: '' });
    return { ok: true, sesjon: lesOverforingssesjon() };
  } catch {
    return { ok: false, errorCode: 'network_error' };
  }
}

function isOnlineNow() {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  return true;
}

/**
 * Pushar ventande lokale endringar/tombstones til serveren.
 * Haldar på køa ved offline, 429 eller nettverksfeil slik at dei blir prøvde igjen seinare.
 *
 * @param {{ fetchImpl?: typeof fetch, session?: object | null, nowMs?: number }} [options]
 * @returns {Promise<{ ok: boolean, pushed: number, status?: number, needsAuth?: boolean, errorCode?: string, retryAfter?: number }>}
 */
export async function pushPendingSpeechChanges(options = {}) {
  if (!isSpeechSyncEnabled()) return { ok: false, pushed: 0, errorCode: 'sync_disabled' };
  if (!isOnlineNow()) return { ok: false, pushed: 0, errorCode: 'offline' };

  const queue = getSpeechSyncQueue();
  if (queue.length === 0) return { ok: true, pushed: 0 };

  const doFetch = options.fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (!doFetch) return { ok: false, pushed: 0, errorCode: 'network_error' };

  const session = options.session || await ensureSpeechSyncSession({ fetchImpl: doFetch });
  if (!session?.token) {
    updateSpeechSyncMeta({ needsAuth: true, lastErrorCode: 'login_required' });
    return { ok: false, pushed: 0, status: 401, needsAuth: true, errorCode: 'login_required' };
  }

  const nowMs = options.nowMs ?? Date.now();
  let remaining = [...queue];
  let totalPushed = 0;

  while (remaining.length > 0) {
    const batch = remaining.slice(0, PUSH_BATCH_SIZE);
    try {
      const resp = await doFetch(`${getSpeechSyncApiBase()}/sync`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.token}`,
        },
        body: JSON.stringify({ changes: batch }),
        cache: 'no-store',
      });
      const data = await resp.json().catch(() => null);
      if (resp.status === 401) {
        updateSpeechSyncMeta({ needsAuth: true, lastErrorCode: 'login_required' });
        return { ok: false, pushed: totalPushed, status: 401, needsAuth: true, errorCode: 'login_required' };
      }
      if (resp.status === 429) {
        const retryAfter = Number(resp.headers?.get?.('Retry-After')) || Number(data?.errorParams?.retryAfter) || 60;
        updateSpeechSyncMeta({ lastErrorCode: 'rate_limited', lastError: data?.error || '' });
        return { ok: false, pushed: totalPushed, status: 429, errorCode: 'rate_limited', retryAfter };
      }
      if (!resp.ok || !data?.ok) {
        updateSpeechSyncMeta({ lastErrorCode: data?.errorCode || 'sync_failed', lastError: data?.error || '' });
        return { ok: false, pushed: totalPushed, status: resp.status, errorCode: data?.errorCode || 'sync_failed' };
      }

      remaining = remaining.slice(batch.length);
      writeSpeechSyncQueue(remaining);
      totalPushed += batch.length;

      if (Array.isArray(data.pairs)) {
        const merged = mergeSpeechPairRecords(getAllLocalSpeechRecords({ nowMs }), data.pairs, { nowMs });
        saveAllLocalSpeechRecords(merged);
      }

      const etag = resp.headers?.get?.('ETag') || data.etag || null;
      updateSpeechSyncMeta({
        lastSyncAt: new Date(nowMs).toISOString(),
        lastSyncMs: nowMs,
        etag,
        lastServerTime: data.serverTime || new Date(nowMs).toISOString(),
        lastError: '',
        lastErrorCode: '',
        needsAuth: false,
      });
    } catch {
      return { ok: false, pushed: totalPushed, errorCode: 'network_error' };
    }
  }

  return { ok: true, pushed: totalPushed };
}

/**
 * Køyrer full tovegs synkronisering (push ventande kø + hent oppdateringar med ETag/since).
 *
 * @param {{ force?: boolean, forceFull?: boolean, fetchImpl?: typeof fetch, nowMs?: number, session?: object | null }} [options]
 * @returns {Promise<{ ok: boolean, notModified?: boolean, skipped?: boolean, needsAuth?: boolean, status?: number, errorCode?: string, activeCount?: number }>}
 */
export async function syncSpeechPairsNow(options = {}) {
  if (syncInFlight) return syncInFlight;

  const runner = (async () => {
    if (!isSpeechSyncEnabled()) {
      return { ok: false, skipped: true, errorCode: 'sync_disabled' };
    }
    if (!isOnlineNow()) {
      return { ok: false, skipped: true, errorCode: 'offline' };
    }

    const nowMs = options.nowMs ?? Date.now();
    const meta = getSpeechSyncMeta();
    const queue = getSpeechSyncQueue();

    // Ved automatisk oppstartssynk (force !== true), ikkje hent unødig ofte om køa er tom
    if (!options.force && queue.length === 0 && meta.lastSyncMs > 0 && (nowMs - meta.lastSyncMs) < SPEECH_SYNC_STARTUP_INTERVAL_MS) {
      return { ok: true, skipped: true, activeCount: getLocalLearnedPairs().length };
    }

    const doFetch = options.fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!doFetch) {
      return { ok: false, errorCode: 'network_error' };
    }

    const session = options.session || await ensureSpeechSyncSession({ fetchImpl: doFetch });
    if (!session?.token) {
      updateSpeechSyncMeta({ needsAuth: true, lastErrorCode: 'login_required' });
      return { ok: false, needsAuth: true, status: 401, errorCode: 'login_required' };
    }

    // Første synk på eininga: legg eksisterande lokale par inn i køa slik at dei blir sende opp
    if (!meta.lastSyncAt || options.forceFull) {
      const localAll = getAllLocalSpeechRecords({ nowMs });
      if (localAll.length > 0) {
        enqueueSpeechSyncChanges(localAll);
      }
    }

    const hasPending = getSpeechSyncQueue().length > 0;
    if (hasPending) {
      const pushRes = await pushPendingSpeechChanges({ fetchImpl: doFetch, session, nowMs });
      if (!pushRes.ok) {
        return pushRes;
      }
      // pushPendingSpeechChanges returnerte allereie heile den sorterte serverlista og oppdaterte meta
      return { ok: true, notModified: false, activeCount: getLocalLearnedPairs().length };
    }

    // Hent oppdateringar frå serveren med ETag (og since-tidsstempel når me har synka før)
    const useSince = Boolean(meta.lastServerTime && !options.forceFull);
    const url = useSince
      ? `${getSpeechSyncApiBase()}?since=${encodeURIComponent(meta.lastServerTime)}`
      : getSpeechSyncApiBase();

    const headers = { Authorization: `Bearer ${session.token}` };
    if (meta.etag && !options.forceFull) {
      headers['If-None-Match'] = meta.etag;
    }

    try {
      const resp = await doFetch(url, { method: 'GET', headers, cache: 'no-store' });
      if (resp.status === 304) {
        const etag = resp.headers?.get?.('ETag') || meta.etag;
        updateSpeechSyncMeta({
          lastSyncAt: new Date(nowMs).toISOString(),
          lastSyncMs: nowMs,
          etag,
          lastError: '',
          lastErrorCode: '',
          needsAuth: false,
        });
        return { ok: true, notModified: true, status: 304, activeCount: getLocalLearnedPairs().length };
      }

      const data = await resp.json().catch(() => null);
      if (resp.status === 401) {
        updateSpeechSyncMeta({ needsAuth: true, lastErrorCode: 'login_required' });
        return { ok: false, needsAuth: true, status: 401, errorCode: 'login_required' };
      }
      if (resp.status === 429) {
        const retryAfter = Number(resp.headers?.get?.('Retry-After')) || Number(data?.errorParams?.retryAfter) || 60;
        updateSpeechSyncMeta({ lastErrorCode: 'rate_limited', lastError: data?.error || '' });
        return { ok: false, status: 429, errorCode: 'rate_limited', retryAfter };
      }
      if (!resp.ok || !data) {
        updateSpeechSyncMeta({ lastErrorCode: data?.errorCode || 'sync_failed', lastError: data?.error || '' });
        return { ok: false, status: resp.status, errorCode: data?.errorCode || 'sync_failed' };
      }

      if (Array.isArray(data.pairs)) {
        const merged = mergeSpeechPairRecords(getAllLocalSpeechRecords({ nowMs }), data.pairs, { nowMs });
        saveAllLocalSpeechRecords(merged);
      }

      let finalEtag = resp.headers?.get?.('ETag') || data.etag || null;
      let finalServerTime = (!useSince || (Array.isArray(data.pairs) && data.pairs.length > 0))
        ? (data.serverTime || new Date(nowMs).toISOString())
        : meta.lastServerTime;
      let serverActiveCount = (data.activeCount !== undefined && data.activeCount !== null && Number.isFinite(Number(data.activeCount)))
        ? Number(data.activeCount)
        : null;

      // Sjølvlækande avstemming 1: dersom serveren har fleire aktive par enn me har lokalt
      // etter ein ?since=-delta, hentar me heile lista éin gong slik at ingenting manglar.
      let localActiveCount = getLocalLearnedPairs().length;
      if (useSince && serverActiveCount !== null && localActiveCount < serverActiveCount) {
        const fullResp = await doFetch(getSpeechSyncApiBase(), {
          method: 'GET',
          headers: { Authorization: `Bearer ${session.token}` },
          cache: 'no-store',
        });
        const fullData = await fullResp.json().catch(() => null);
        if (fullResp.ok && fullData) {
          if (Array.isArray(fullData.pairs)) {
            const fullMerged = mergeSpeechPairRecords(getAllLocalSpeechRecords({ nowMs }), fullData.pairs, { nowMs });
            saveAllLocalSpeechRecords(fullMerged);
          }
          finalEtag = fullResp.headers?.get?.('ETag') || fullData.etag || finalEtag;
          finalServerTime = fullData.serverTime || new Date(nowMs).toISOString();
          if (fullData.activeCount !== undefined && fullData.activeCount !== null && Number.isFinite(Number(fullData.activeCount))) {
            serverActiveCount = Number(fullData.activeCount);
          }
          localActiveCount = getLocalLearnedPairs().length;
        }
      }

      updateSpeechSyncMeta({
        lastSyncAt: new Date(nowMs).toISOString(),
        lastSyncMs: nowMs,
        etag: finalEtag,
        lastServerTime: finalServerTime,
        lastError: '',
        lastErrorCode: '',
        needsAuth: false,
      });

      // Sjølvlækande avstemming 2: dersom denne eininga har fleire aktive par lokalt enn
      // serveren har (t.d. frå før synk vart aktivert), pushar me dei lokale para opp.
      if (serverActiveCount !== null && localActiveCount > serverActiveCount) {
        const localAll = getAllLocalSpeechRecords({ nowMs });
        if (localAll.length > 0) {
          enqueueSpeechSyncChanges(localAll);
          const reconcilePush = await pushPendingSpeechChanges({ fetchImpl: doFetch, session, nowMs });
          if (!reconcilePush.ok) {
            return reconcilePush;
          }
        }
      }

      return { ok: true, notModified: false, status: 200, activeCount: getLocalLearnedPairs().length };
    } catch {
      updateSpeechSyncMeta({ lastErrorCode: 'network_error' });
      return { ok: false, errorCode: 'network_error' };
    }
  })();

  syncInFlight = runner;
  try {
    return await runner;
  } finally {
    syncInFlight = null;
  }
}

/**
 * Slettar alle brukaren sine synkroniserte tale-tekstpar frå serveren.
 *
 * @param {{ fetchImpl?: typeof fetch, session?: object | null }} [options]
 * @returns {Promise<{ ok: boolean, deletedCount?: number, needsAuth?: boolean, status?: number, errorCode?: string }>}
 */
export async function deleteAllSyncedSpeechPairsFromServer(options = {}) {
  if (!isOnlineNow()) return { ok: false, errorCode: 'offline' };
  const doFetch = options.fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (!doFetch) return { ok: false, errorCode: 'network_error' };

  const session = options.session || await ensureSpeechSyncSession({ fetchImpl: doFetch });
  if (!session?.token) {
    updateSpeechSyncMeta({ needsAuth: true, lastErrorCode: 'login_required' });
    return { ok: false, needsAuth: true, status: 401, errorCode: 'login_required' };
  }

  try {
    const resp = await doFetch(`${getSpeechSyncApiBase()}/slett-alle`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.token}`,
      },
      body: '{}',
      cache: 'no-store',
    });
    const data = await resp.json().catch(() => null);
    if (resp.status === 401) {
      updateSpeechSyncMeta({ needsAuth: true, lastErrorCode: 'login_required' });
      return { ok: false, needsAuth: true, status: 401, errorCode: 'login_required' };
    }
    if (resp.status === 429) {
      return { ok: false, status: 429, errorCode: 'rate_limited' };
    }
    if (!resp.ok || !data?.ok) {
      return { ok: false, status: resp.status, errorCode: data?.errorCode || 'delete_failed' };
    }

    writeSpeechSyncQueue([]);
    updateSpeechSyncMeta({
      lastSyncAt: null,
      lastSyncMs: 0,
      etag: null,
      lastServerTime: null,
      lastError: '',
      lastErrorCode: '',
      needsAuth: false,
    });
    return { ok: true, deletedCount: Number(data.deletedCount) || 0 };
  } catch {
    return { ok: false, errorCode: 'network_error' };
  }
}

// --- Valfri felles ordliste (lesing dersom konfigurert) ---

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
    const speciesName = normalizeTargetText(entry.speciesName ?? entry.species ?? '');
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
  if (!isOnlineNow()) {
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
  // Rydd eventuelle gamle nøklar frå tidlegare anonym deling
  removeStorageKey('kryss_share_speech_corrections_v1');
  removeStorageKey('kryss_speech_outbox_v1');

  if (!onlineListenerRegistered && typeof window !== 'undefined') {
    onlineListenerRegistered = true;
    window.addEventListener('online', () => {
      if (isSpeechSyncEnabled()) {
        void syncSpeechPairsNow({ force: false });
      }
      void syncCommunityAliasesIfNeeded();
    });
    window.addEventListener(KONTOKONTEKST_ENDRET, () => {
      updateSpeechSyncMeta({ etag: null, lastServerTime: null, needsAuth: false });
    });
  }
  if (isOnlineNow()) {
    if (isSpeechSyncEnabled()) {
      void syncSpeechPairsNow({ force: false });
    }
    void syncCommunityAliasesIfNeeded();
  }
}

// --- Matching mot lærte tekstpar ---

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
