/**
 * Hovedtråd-klient og livssyklusstyring for offline NB-Whisper talemodell.
 *
 * Håndterer:
 * - Kommunikasjon med Web Worker (/js/whisper-worker.js) uten å blokkere UI
 * - Nedlasting, fremdriftssporing (prosent + MB), statuslagring og sletting fra Cache Storage
 * - Kontekst-prompting for Modus A (fuglearter/underarter) og Modus B (lokaliteter/stedsnavn)
 */

import { buildSeasonalSpeciesSeedNames } from './species-phenology.js';

export const WHISPER_MODEL_ID = 'onnx-community/nb-whisper-base-ONNX';
export const WHISPER_STORAGE_KEY = 'kryss_whisper_model_v1';
export const WHISPER_BACKEND_KEY = 'kryss_whisper_backend_v1';
export const WHISPER_ACTIVE_VARIANT_KEY = 'kryss_whisper_active_variant_v1';
export const WHISPER_DIAG_KEY = 'kryss_whisper_last_diag_v1';
export const WHISPER_WORKER_DIAG_KEY = 'kryss_whisper_worker_diag_v1';
export const TRANSFORMERS_CACHE_NAME = 'transformers-cache';
export const WHISPER_RUNTIME_CACHE_NAME = 'kryss-whisper-runtime-v1';
export const WHISPER_APPROX_SIZE_MB = 200;

export const WHISPER_MODEL_VARIANTS = Object.freeze([
  {
    id: 'webgpu-fp32-q4',
    label: 'GPU · WebGPU (fp32/q4)',
    badge: 'Tilrådd',
    badgeKey: 'settings.whisper.badge_recommended',
    recommended: true,
    device: 'webgpu',
    dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' },
    dtypeLabel: 'fp32/q4',
    approxSizeMB: 200,
    detectFiles: ['decoder_model_merged_q4.onnx'],
    onnxFiles: ['encoder_model.onnx', 'decoder_model_merged_q4.onnx'],
  },
  {
    id: 'wasm-q8',
    label: 'CPU · WASM (q8)',
    badge: 'Alternativ',
    badgeKey: 'settings.whisper.badge_alternative',
    descriptionKey: 'settings.whisper.wasm_alt_desc',
    device: 'wasm',
    dtype: 'q8',
    dtypeLabel: 'q8',
    approxSizeMB: 174,
    detectFiles: ['decoder_model_merged_quantized.onnx', 'encoder_model_quantized.onnx', 'model_quantized.onnx'],
    onnxFiles: ['encoder_model_quantized.onnx', 'decoder_model_merged_quantized.onnx', 'model_quantized.onnx'],
  },
]);

export function getWhisperModelVariant(variantId) {
  return WHISPER_MODEL_VARIANTS.find((v) => v.id === variantId) || WHISPER_MODEL_VARIANTS[0];
}

const WORKER_SCRIPT_URL = '/js/whisper-worker.js';

/**
 * Kuratert frøliste (~50 representative og fonetisk ulike norske fuglenavn) som
 * setter NB-Whisper i ornitologisk modus innenfor grensen på ~224 tokens.
 * Hele databasen (~600+ arter og underarter) matches i etterbehandlingen (tale-matcher.js).
 */
export const CURATED_BIRD_SEED_NAMES = [
  'kråke',
  'gråspurv',
  'skjære',
  'svarttrost',
  'kjøttmeis',
  'blåmeis',
  'gråmåke',
  'sildemåke',
  'stokkand',
  'ringdue',
  'gråsisik',
  'lauvsongar',
  'rødstrupe',
  'rødvingetrost',
  'tjeld',
  'bokfink',
  'bjørkefink',
  'grønnfink',
  'grønnsisik',
  'dompap',
  'gulspurv',
  'sivspurv',
  'snøspurv',
  'gjerdesmett',
  'fuglekonge',
  'gransanger',
  'hagesanger',
  'munk',
  'svarthvit fluesnapper',
  'rødstjert',
  'svartrødstjert',
  'steinskvett',
  'heipiplerke',
  'tundrapiplerke',
  'linerle',
  'sidensvans',
  'stillits',
  'havørn',
  'spurvehauk',
  'tårnfalk',
  'kattugle',
  'flaggspett',
  'ærfugl',
  'havelle',
  'svartand',
  'siland',
  'gråhegre',
  'sangsvane',
  'dvergdykkar',
  'polarmåke',
];

/**
 * Bygger initial_prompt for Modus A (arter og underarter).
 * Begrenset til maks 50 navn for å holde seg trygt innenfor Whisper sin 224-token-grense.
 * For fugl ('8') brukes sesongbasert/kuratert fugleliste; for alle andre artsgrupper
 * brukes kun artsgruppens egne navn (aldri fuglenavn). Ved fleirval (`speciesGroups` med > 1 gruppe)
 * kombinerast berre namn frå dei avhuka artsgruppene.
 *
 * @param {string[] | { month?: number, extraNames?: string[], localSpeciesNames?: string[], maxNames?: number, speciesGroup?: string, speciesGroups?: string[], groupName?: string, groupNames?: string[] }} [extraNames]
 * @param {number} [maxNames=50]
 * @param {{ month?: number, localSpeciesNames?: string[], speciesGroup?: string, speciesGroups?: string[], groupName?: string, groupNames?: string[] }} [options]
 * @returns {string}
 */
export function buildSpeciesInitialPrompt(extraNames = [], maxNames = 50, options = {}) {
  const isOptionsObj = extraNames && !Array.isArray(extraNames) && typeof extraNames === 'object';
  const resolvedExtra = isOptionsObj ? (extraNames.extraNames || []) : (Array.isArray(extraNames) ? extraNames : []);
  const resolvedMax = isOptionsObj ? (extraNames.maxNames ?? 50) : maxNames;
  const resolvedMonth = isOptionsObj ? extraNames.month : options?.month;
  const localSpeciesNames = isOptionsObj ? (extraNames.localSpeciesNames || []) : (options?.localSpeciesNames || []);
  const rawGroups = isOptionsObj ? extraNames.speciesGroups : options?.speciesGroups;
  const normalizedGroups = Array.isArray(rawGroups)
    ? [...new Set(rawGroups.map((g) => String(g ?? '').trim()).filter(Boolean))]
    : [];
  const speciesGroup = normalizedGroups.length === 1
    ? normalizedGroups[0]
    : (String((isOptionsObj ? extraNames.speciesGroup : options?.speciesGroup) || '8').trim() || '8');
  const groupName = String((isOptionsObj ? extraNames.groupName : options?.groupName) || '').trim();
  const rawGroupNames = isOptionsObj ? extraNames.groupNames : options?.groupNames;
  const groupNames = Array.isArray(rawGroupNames)
    ? [...new Set(rawGroupNames.map((n) => String(n || '').trim()).filter(Boolean))]
    : [];

  const cap = Math.max(1, Math.min(55, Number(resolvedMax) || 50));

  if (normalizedGroups.length > 1) {
    const seen = new Set();
    const names = [];
    const addUnique = (raw) => {
      const clean = String(raw || '').trim();
      if (!clean) return;
      const key = clean.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      names.push(clean);
    };

    for (const raw of [...localSpeciesNames, ...resolvedExtra]) {
      addUnique(raw);
      if (names.length >= cap) break;
    }

    // Fyll eventuelt ledig plass med sesong-/kuraterte fuglenamn berre når fugl ('8') er blant dei valde gruppene
    if (names.length < cap && normalizedGroups.includes('8')) {
      const birdPool = (Number.isInteger(Number(resolvedMonth)) && Number(resolvedMonth) >= 1 && Number(resolvedMonth) <= 12)
        ? buildSeasonalSpeciesSeedNames({
            month: Number(resolvedMonth),
            extraNames: [],
            localSpeciesNames: [],
            maxNames: cap,
          })
        : CURATED_BIRD_SEED_NAMES;
      for (const raw of birdPool) {
        addUnique(raw);
        if (names.length >= cap) break;
      }
    }

    const prefix = groupNames.length > 0
      ? `Norske artsnamn (${groupNames.map((n) => n.toLowerCase()).join(', ')})`
      : 'Norske artsnamn';
    return names.length > 0 ? `${prefix}: ${names.join(', ')}.` : `${prefix}.`;
  }

  if (speciesGroup !== '8') {
    const seen = new Set();
    const names = [];
    for (const raw of [...localSpeciesNames, ...resolvedExtra]) {
      const clean = String(raw || '').trim();
      if (!clean) continue;
      const key = clean.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      names.push(clean);
      if (names.length >= cap) break;
    }
    const lowerGroup = groupName.toLowerCase();
    const prefix = !lowerGroup
      ? 'Norske artsnamn'
      : lowerGroup === 'pattedyr'
        ? 'Norske pattedyrnamn'
        : `Norske artsnamn (${lowerGroup})`;
    return names.length > 0 ? `${prefix}: ${names.join(', ')}.` : `${prefix}.`;
  }

  if (Number.isInteger(Number(resolvedMonth)) && Number(resolvedMonth) >= 1 && Number(resolvedMonth) <= 12) {
    const seasonalNames = buildSeasonalSpeciesSeedNames({
      month: Number(resolvedMonth),
      extraNames: resolvedExtra,
      localSpeciesNames,
      maxNames: cap,
    });
    return `Norske fuglenamn: ${seasonalNames.join(', ')}.`;
  }

  const seen = new Set();
  const names = [];

  for (const raw of [...localSpeciesNames, ...resolvedExtra, ...CURATED_BIRD_SEED_NAMES]) {
    const clean = String(raw || '').trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(clean);
    if (names.length >= cap) break;
  }

  return `Norske fuglenamn: ${names.join(', ')}.`;
}

/**
 * Bygger dynamisk initial_prompt for Modus B (lokaliteter / stedsnavn).
 * Sender inntil ~50 nærliggende eller lokalt lagrede lokalitetsnavn slik at
 * Whisper vekter lokale vestlandske/norske stedsnavn sterkt.
 *
 * @param {Array<string|{ name?: string }>} localities
 * @param {number} [maxNames=50]
 * @param {{ speciesGroup?: string, speciesGroups?: string[] }} [options]
 * @returns {string}
 */
export function buildLocalityInitialPrompt(localities = [], maxNames = 50, options = {}) {
  const seen = new Set();
  const names = [];
  const cap = Math.max(1, Math.min(55, Number(maxNames) || 50));
  const rawGroups = Array.isArray(options?.speciesGroups)
    ? options.speciesGroups.map((g) => String(g ?? '').trim()).filter(Boolean)
    : [];
  const speciesGroup = String(options?.speciesGroup || '8').trim() || '8';
  const includesBirds = rawGroups.length > 0 ? rawGroups.includes('8') : speciesGroup === '8';
  const locPrefix = includesBirds
    ? 'Norske stadnamn og fuglelokalitetar'
    : 'Norske stadnamn og lokalitetar';

  for (const entry of Array.isArray(localities) ? localities : []) {
    const raw = typeof entry === 'string' ? entry : entry?.name;
    const clean = String(raw || '').replace(/\s+/g, ' ').trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(clean);
    if (names.length >= cap) break;
  }

  if (names.length === 0) {
    return `${locPrefix}.`;
  }
  return `${locPrefix}: ${names.join(', ')}.`;
}

/**
 * Formaterer antall byte til lesbar MB-streng (f.eks. «42,5 MB»).
 * @param {number} bytes
 * @returns {string}
 */
export function formatBytesToMB(bytes) {
  const mb = Math.max(0, Number(bytes) || 0) / (1024 * 1024);
  return `${mb.toFixed(1).replace('.', ',')} MB`;
}

/**
 * Leser lagret modellmetadata fra localStorage.
 * @returns {{ ready: boolean, modelId?: string, bytes?: number, downloadedAt?: string, device?: string } | null}
 */
export function readStoredWhisperMeta() {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(WHISPER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function writeStoredWhisperMeta(meta) {
  try {
    if (typeof localStorage === 'undefined') return;
    if (!meta) {
      localStorage.removeItem(WHISPER_STORAGE_KEY);
    } else {
      localStorage.setItem(WHISPER_STORAGE_KEY, JSON.stringify(meta));
    }
  } catch {
    // Ignorer localStorage-feil
  }
}

/**
 * Returnerer aktiv modellvariant-ID ('webgpu-fp32-q4' som standard, eller 'wasm-q8').
 * @returns {string}
 */
export function getActiveWhisperVariantId() {
  try {
    if (typeof localStorage !== 'undefined') {
      const stored = localStorage.getItem(WHISPER_ACTIVE_VARIANT_KEY);
      if (stored && WHISPER_MODEL_VARIANTS.some((v) => v.id === stored)) {
        return stored;
      }
      if (stored === 'webgpu-fp32') {
        return 'webgpu-fp32-q4';
      }
      if (localStorage.getItem(WHISPER_BACKEND_KEY) === 'wasm') {
        return 'wasm-q8';
      }
    }
  } catch {
    // Ignorer
  }
  return 'webgpu-fp32-q4';
}

function writeActiveWhisperVariantId(variantId) {
  const variant = getWhisperModelVariant(variantId);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(WHISPER_ACTIVE_VARIANT_KEY, variant.id);
      localStorage.setItem(WHISPER_BACKEND_KEY, variant.device);
    }
  } catch {
    // Ignorer localStorage-feil
  }
  return variant;
}

/**
 * Returnerer føretrekt talemotor ('webgpu' som standard, eller 'wasm').
 * @returns {'wasm'|'webgpu'}
 */
export function getPreferredWhisperBackend() {
  return getWhisperModelVariant(getActiveWhisperVariantId()).device;
}

/**
 * Lagrar føretrekt talemotor og terminerer workeren slik at neste bruk (eller warmup)
 * lastar inn med den nye motoren.
 * @param {'wasm'|'webgpu'} backend
 * @returns {'wasm'|'webgpu'}
 */
export function setPreferredWhisperBackend(backend) {
  const chosen = backend === 'webgpu' ? 'webgpu' : 'wasm';
  const variantId = chosen === 'webgpu' ? 'webgpu-fp32-q4' : 'wasm-q8';
  const variant = writeActiveWhisperVariantId(variantId);
  terminateWhisperWorker();
  const existing = readStoredWhisperMeta();
  if (existing && existing.ready) {
    writeStoredWhisperMeta({
      ...existing,
      device: variant.device,
      dtype: variant.dtypeLabel,
      variantId: variant.id,
    });
  }
  return chosen;
}

/**
 * Leser siste lagra diagnose frå Whisper-transkripsjon (motor, dtype, trådar, ms, råtekst).
 * @returns {{ device?: string, dtype?: string, numThreads?: number, durationMs?: number, rawText?: string, at?: string } | null}
 */
export function readLastWhisperDiagnostics() {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(WHISPER_DIAG_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function writeLastWhisperDiagnostics(diag) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(WHISPER_DIAG_KEY, JSON.stringify({
      ...diag,
      at: new Date().toISOString(),
    }));
  } catch {
    // Ignorer localStorage-feil
  }
}

export const WHISPER_REC_DIAG_KEY = 'kryss_whisper_rec_diag_v1';

const MAX_WORKER_DIAG_HISTORY = 6;

function createEmptyWorkerDiagnostics() {
  const isIsolated = typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated === true;
  const hasSab = typeof SharedArrayBuffer !== 'undefined';
  return {
    workerStatus: 'idle',
    workerId: 0,
    workerReused: false,
    sessionLoaded: false,
    attemptCount: 0,
    lastDurationMs: null,
    lastInferenceMs: null,
    lastError: null,
    device: null,
    dtype: null,
    numThreads: 1,
    crossOriginIsolated: isIsolated,
    hasSharedArrayBuffer: hasSab,
    history: [],
    updatedAt: null,
  };
}

let workerDiagnosticsState = createEmptyWorkerDiagnostics();

function persistWorkerDiagnostics() {
  const snapshot = {
    ...workerDiagnosticsState,
    history: Array.isArray(workerDiagnosticsState.history)
      ? workerDiagnosticsState.history.map((item) => ({ ...item }))
      : [],
    updatedAt: new Date().toISOString(),
  };
  workerDiagnosticsState.updatedAt = snapshot.updatedAt;
  try {
    if (typeof globalThis !== 'undefined') {
      globalThis.__kryssWhisperDebug = snapshot;
    }
  } catch {
    // Ignorer
  }
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(WHISPER_WORKER_DIAG_KEY, JSON.stringify(snapshot));
    }
  } catch {
    // Ignorer localStorage-feil
  }
  return snapshot;
}

function updateWorkerDiagnostics(patch, { notify = true } = {}) {
  workerDiagnosticsState = {
    ...workerDiagnosticsState,
    ...(patch && typeof patch === 'object' ? patch : {}),
  };
  const snapshot = persistWorkerDiagnostics();
  if (notify) {
    dispatchWhisperStatusChanged({
      workerStatus: snapshot.workerStatus,
      workerId: snapshot.workerId,
      attemptCount: snapshot.attemptCount,
      lastDurationMs: snapshot.lastDurationMs,
    });
  }
  return snapshot;
}

/**
 * Leser siste lagra worker-livssyklusdiagnose (status, køyretid per søk og worker-gjenbruk).
 * @returns {{
 *   workerStatus: 'idle'|'loading'|'transcribing'|'error',
 *   workerId: number,
 *   workerReused: boolean,
 *   sessionLoaded: boolean,
 *   attemptCount: number,
 *   lastDurationMs: number|null,
 *   lastInferenceMs: number|null,
 *   lastError: string|null,
 *   device: string|null,
 *   dtype: string|null,
 *   numThreads: number,
 *   crossOriginIsolated: boolean,
 *   hasSharedArrayBuffer: boolean,
 *   history: Array<{ attempt: number, workerId: number, status: string, sessionReused: boolean|null, durationMs: number|null, inferenceMs: number|null, startedAt: string, error?: string }>,
 *   updatedAt: string|null,
 * }}
 */
export function readWhisperWorkerDiagnostics() {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(WHISPER_WORKER_DIAG_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          return {
            ...createEmptyWorkerDiagnostics(),
            ...parsed,
            history: Array.isArray(parsed.history) ? parsed.history : [],
          };
        }
      }
    }
  } catch {
    // Fall tilbake til minnetilstand
  }
  return {
    ...workerDiagnosticsState,
    history: Array.isArray(workerDiagnosticsState.history)
      ? workerDiagnosticsState.history.map((item) => ({ ...item }))
      : [],
  };
}

/**
 * Leser siste lagra opptaksdiagnose (varigheit før/etter trim, peak, rms, ev. feil).
 * @returns {{ rawDurationMs?: number, trimmedDurationMs?: number, peak?: number, rms?: number, blobSize?: number, pcmSamples?: number, source?: string, ctxState?: string, mimeType?: string, error?: string, at?: string } | null}
 */
export function readLastRecordingDiagnostics() {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(WHISPER_REC_DIAG_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Lagrar opptaksdiagnose til localStorage så ein kan feilsøka mikrofon/opptak på mobil utan konsoll.
 * @param {Record<string, any>} diag
 */
export function writeLastRecordingDiagnostics(diag) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(WHISPER_REC_DIAG_KEY, JSON.stringify({
      ...(diag && typeof diag === 'object' ? diag : {}),
      at: new Date().toISOString(),
    }));
  } catch {
    // Ignorer localStorage-feil
  }
}

function dispatchWhisperStatusChanged(detail) {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent('whisper:status-changed', { detail }));
  }
}

/**
 * Rask synkron sjekk på om NB-Whisper-modellen er merket som lastet ned og klar.
 * @returns {boolean}
 */
export function isWhisperModelReady() {
  const meta = readStoredWhisperMeta();
  return Boolean(meta && meta.ready === true && meta.modelId === WHISPER_MODEL_ID);
}

function extractCacheFileName(url) {
  const clean = String(url || '').split('?')[0].split('#')[0];
  const idx = clean.lastIndexOf('/');
  return idx >= 0 ? clean.slice(idx + 1) : clean;
}

function matchesAnyFile(url, fileName, candidates) {
  if (!Array.isArray(candidates) || candidates.length === 0) return false;
  return candidates.some((candidate) => (
    fileName === candidate ||
    url.endsWith(`/${candidate}`) ||
    url.includes(candidate)
  ));
}

async function inspectWhisperCacheEntries(cacheStorage) {
  const entries = [];
  let totalBytes = 0;

  if (!cacheStorage || typeof cacheStorage.open !== 'function') {
    return { entries, totalBytes, available: false };
  }

  try {
    const hasCache = typeof cacheStorage.has === 'function'
      ? await cacheStorage.has(TRANSFORMERS_CACHE_NAME)
      : true;
    if (!hasCache) {
      return { entries, totalBytes, available: true };
    }
    const cache = await cacheStorage.open(TRANSFORMERS_CACHE_NAME);
    if (!cache || typeof cache.keys !== 'function') {
      return { entries, totalBytes, available: true };
    }
    const requests = await cache.keys();
    for (const req of Array.isArray(requests) ? requests : []) {
      const url = typeof req === 'string' ? req : req?.url || '';
      if (!url.includes('nb-whisper-base-ONNX')) continue;
      let bytes = 0;
      try {
        const resp = await cache.match(req);
        if (resp) {
          const cl = Number(resp.headers?.get?.('content-length'));
          if (Number.isFinite(cl) && cl > 0) {
            bytes = cl;
          }
        }
      } catch {
        // Ignorer enkeltfil-feil
      }
      totalBytes += bytes;
      entries.push({ req, url, fileName: extractCacheFileName(url), bytes });
    }
    return { entries, totalBytes, available: true };
  } catch {
    return { entries, totalBytes, available: false };
  }
}

/**
 * Kontrollerer status og faktisk lagringsstorleik i Cache Storage for kvar enkelt modellvariant.
 * @param {{ cacheStorage?: CacheStorage|null }} [options]
 * @returns {Promise<{
 *   activeVariantId: string,
 *   downloadingVariantId: string|null,
 *   totalCachedBytes: number,
 *   fileCount: number,
 *   models: Array<{
 *     id: string,
 *     label: string,
 *     badge: string,
 *     device: 'wasm'|'webgpu',
 *     dtypeLabel: string,
 *     approxSizeMB: number,
 *     status: 'not_downloaded'|'downloading'|'ready',
 *     downloaded: boolean,
 *     active: boolean,
 *     cachedBytes: number,
 *   }>
 * }>}
 */
export async function getWhisperModelsStatus(options = {}) {
  const meta = readStoredWhisperMeta();
  const activeVariantId = getActiveWhisperVariantId();
  const cacheStorage = options.cacheStorage !== undefined
    ? options.cacheStorage
    : (typeof caches !== 'undefined' ? caches : null);

  const inspected = await inspectWhisperCacheEntries(cacheStorage);
  const readyByMeta = Boolean(meta && meta.ready === true && meta.modelId === WHISPER_MODEL_ID);

  if (readyByMeta && inspected.available && inspected.entries.length === 0 && !activeDownloadPromise) {
    // OS-et har ryddet cachen — oppdater lokal status slik at brukeren kan laste ned på nytt
    writeStoredWhisperMeta(null);
  }

  const models = WHISPER_MODEL_VARIANTS.map((variant) => {
    const isDownloading = Boolean(activeDownloadPromise && activeDownloadVariantId === variant.id);
    let downloaded = false;
    let variantBytes = 0;

    if (inspected.available) {
      downloaded = inspected.entries.some((e) => matchesAnyFile(e.url, e.fileName, variant.detectFiles));
      if (downloaded) {
        for (const e of inspected.entries) {
          if (matchesAnyFile(e.url, e.fileName, variant.onnxFiles)) {
            variantBytes += e.bytes;
          }
        }
        if (variantBytes === 0 && readyByMeta && (meta?.variantId === variant.id || !meta?.variantId)) {
          variantBytes = Number(meta?.bytes) || 0;
        }
      }
    } else if (readyByMeta && (meta?.variantId ? meta.variantId === variant.id : variant.id === activeVariantId)) {
      downloaded = true;
      variantBytes = Number(meta?.bytes) || 0;
    }

    const status = isDownloading ? 'downloading' : (downloaded ? 'ready' : 'not_downloaded');
    return {
      id: variant.id,
      label: variant.label,
      badge: variant.badge,
      badgeKey: variant.badgeKey || null,
      recommended: Boolean(variant.recommended),
      descriptionKey: variant.descriptionKey || null,
      device: variant.device,
      dtypeLabel: variant.dtypeLabel,
      approxSizeMB: variant.approxSizeMB,
      status,
      downloaded,
      active: downloaded && variant.id === activeVariantId,
      cachedBytes: variantBytes,
    };
  });

  return {
    activeVariantId,
    downloadingVariantId: activeDownloadPromise ? activeDownloadVariantId : null,
    totalCachedBytes: inspected.totalBytes,
    fileCount: inspected.entries.length,
    models,
  };
}

/**
 * Kontrollerer faktisk tilstedeværelse og størrelse på modellfilene i Cache Storage.
 * @param {{ cacheStorage?: CacheStorage|null }} [options]
 * @returns {Promise<{ status: 'not_downloaded'|'downloading'|'ready', ready: boolean, cachedBytes: number, fileCount: number, device: string|null, dtype: string|null, numThreads: number, variantId: string, downloadedAt: string|null }>}
 */
export async function getWhisperModelStatus(options = {}) {
  if (activeDownloadPromise) {
    const activeVar = getWhisperModelVariant(activeDownloadVariantId || getActiveWhisperVariantId());
    return {
      status: 'downloading',
      ready: false,
      cachedBytes: lastDownloadProgress.loadedBytes,
      fileCount: 0,
      device: activeVar.device,
      dtype: activeVar.dtypeLabel,
      numThreads: 1,
      variantId: activeVar.id,
      downloadedAt: null,
    };
  }

  const meta = readStoredWhisperMeta();
  const overview = await getWhisperModelsStatus(options);
  const activeModel = overview.models.find((m) => m.active)
    || overview.models.find((m) => m.downloaded)
    || null;

  const verifiedReady = Boolean(activeModel && activeModel.downloaded);
  const activeVariant = getWhisperModelVariant(activeModel ? activeModel.id : overview.activeVariantId);

  return {
    status: verifiedReady ? 'ready' : 'not_downloaded',
    ready: verifiedReady,
    cachedBytes: overview.totalCachedBytes || (verifiedReady ? (activeModel?.cachedBytes || Number(meta?.bytes) || 0) : 0),
    fileCount: overview.fileCount,
    device: verifiedReady ? activeVariant.device : null,
    dtype: verifiedReady ? activeVariant.dtypeLabel : null,
    numThreads: verifiedReady ? (Number(meta?.numThreads) || 1) : 1,
    variantId: activeVariant.id,
    downloadedAt: verifiedReady ? (meta?.downloadedAt || null) : null,
  };
}

/**
 * Bytter aktiv modellvariant og terminerer eksisterande worker slik at ein feila
 * GPU/ONNX-sesjon aldri kan forgifta neste modell.
 *
 * @param {string} variantId
 * @param {{ cacheStorage?: CacheStorage|null, force?: boolean }} [options]
 * @returns {Promise<{ variantId: string, device: 'wasm'|'webgpu', dtype: string }>}
 */
export async function selectWhisperModelVariant(variantId, options = {}) {
  const variant = getWhisperModelVariant(variantId);
  terminateWhisperWorker();

  if (!options.force) {
    const overview = await getWhisperModelsStatus(options);
    const target = overview.models.find((m) => m.id === variant.id);
    if (!target || !target.downloaded) {
      throw new Error(`Modellen «${variant.label}» er ikkje lasta ned enno`);
    }
  }

  writeActiveWhisperVariantId(variant.id);
  const existing = readStoredWhisperMeta();
  const nextMeta = {
    ready: true,
    modelId: WHISPER_MODEL_ID,
    variantId: variant.id,
    bytes: Number(existing?.bytes) || 0,
    device: variant.device,
    dtype: variant.dtypeLabel,
    numThreads: variant.device === 'wasm' ? (Number(existing?.numThreads) || 1) : 1,
    downloadedAt: existing?.downloadedAt || new Date().toISOString(),
  };
  writeStoredWhisperMeta(nextMeta);
  dispatchWhisperStatusChanged({ status: 'ready', ...nextMeta });

  return {
    variantId: variant.id,
    device: variant.device,
    dtype: variant.dtypeLabel,
  };
}

// ------------------------------------------------------------------
// Worker-klient (singleton per sideøkt)
// ------------------------------------------------------------------

/** @type {Worker|null} */
let workerInstance = null;
let workerGeneration = 0;
let nextRequestId = 1;
/** @type {Map<number, { resolve: Function, reject: Function, onProgress?: Function, onLifecycle?: Function }>} */
const pendingRequests = new Map();
/** @type {Promise<any>|null} */
let activeDownloadPromise = null;
/** @type {string|null} */
let activeDownloadVariantId = null;
/** @type {Promise<void>|null} */
let activeWarmUpPromise = null;
let workerWarmedUp = false;
let lastDownloadProgress = { percent: 0, loadedBytes: 0, totalBytes: 0, file: '', status: '' };

/**
 * Tillater injisering av en mock-worker i enhetstester.
 * @type {(() => Worker) | null}
 */
let customWorkerFactory = null;

/**
 * @param {(() => Worker) | null} factory
 */
export function _setWhisperWorkerFactoryForTests(factory) {
  terminateWhisperWorker();
  workerGeneration = 0;
  workerDiagnosticsState = createEmptyWorkerDiagnostics();
  customWorkerFactory = typeof factory === 'function' ? factory : null;
}

function getOrCreateWorker() {
  if (workerInstance) return workerInstance;

  if (customWorkerFactory) {
    workerInstance = customWorkerFactory();
  } else {
    if (typeof Worker === 'undefined') {
      throw new Error('Web Worker støttes ikke i denne nettleseren');
    }
    workerInstance = new Worker(WORKER_SCRIPT_URL, { type: 'module' });
  }
  workerGeneration += 1;
  workerDiagnosticsState.workerId = workerGeneration;
  workerDiagnosticsState.sessionLoaded = false;

  const handleMessage = (event) => {
    const msg = event?.data;
    if (!msg || typeof msg !== 'object') return;
    const entry = pendingRequests.get(msg.id);

    if (msg.type === 'lifecycle') {
      const nextStatus = msg.workerStatus;
      if (nextStatus === 'loading' || nextStatus === 'transcribing' || nextStatus === 'idle' || nextStatus === 'error') {
        if (entry && typeof entry.onLifecycle === 'function') {
          entry.onLifecycle(nextStatus);
        } else {
          updateWorkerDiagnostics({ workerStatus: nextStatus });
        }
      }
      return;
    }

    if (!entry) return;

    if (msg.type === 'progress') {
      lastDownloadProgress = {
        percent: Number(msg.percent) || 0,
        loadedBytes: Number(msg.loadedBytes) || 0,
        totalBytes: Number(msg.totalBytes) || 0,
        file: msg.file || '',
        status: msg.status || 'progress',
      };
      if (typeof entry.onProgress === 'function') {
        entry.onProgress({
          ...lastDownloadProgress,
          loadedMB: formatBytesToMB(lastDownloadProgress.loadedBytes),
          totalMB: formatBytesToMB(lastDownloadProgress.totalBytes),
        });
      }
      return;
    }

    pendingRequests.delete(msg.id);
    if (msg.type === 'error') {
      entry.reject(new Error(msg.error || 'Feil i talemodell-worker'));
    } else {
      entry.resolve(msg);
    }
  };

  const handleError = (err) => {
    const message = err?.message || 'Talemodell-workeren stoppet uventet';
    for (const [, entry] of pendingRequests.entries()) {
      entry.reject(new Error(message));
    }
    pendingRequests.clear();
    workerInstance = null;
    workerWarmedUp = false;
    activeWarmUpPromise = null;
    updateWorkerDiagnostics({
      workerStatus: 'error',
      sessionLoaded: false,
      lastError: message,
    });
  };

  if (typeof workerInstance.addEventListener === 'function') {
    workerInstance.addEventListener('message', handleMessage);
    workerInstance.addEventListener('error', handleError);
    workerInstance.addEventListener('messageerror', handleError);
  } else {
    workerInstance.onmessage = handleMessage;
    workerInstance.onerror = handleError;
  }

  return workerInstance;
}

function sendWorkerRequest(payload, { onProgress, onLifecycle, transfer } = {}) {
  const worker = getOrCreateWorker();
  const id = nextRequestId++;
  return new Promise((resolve, reject) => {
    pendingRequests.set(id, { resolve, reject, onProgress, onLifecycle });
    try {
      if (Array.isArray(transfer) && transfer.length > 0) {
        worker.postMessage({ ...payload, id }, transfer);
      } else {
        worker.postMessage({ ...payload, id });
      }
    } catch (err) {
      pendingRequests.delete(id);
      reject(err);
    }
  });
}

/**
 * Avslutter worker-tråden og tømmer ventende forespørsler.
 */
export function terminateWhisperWorker() {
  if (workerInstance && typeof workerInstance.terminate === 'function') {
    try {
      workerInstance.terminate();
    } catch {
      // Ignorer
    }
  }
  workerInstance = null;
  activeDownloadPromise = null;
  activeDownloadVariantId = null;
  activeWarmUpPromise = null;
  workerWarmedUp = false;
  workerDiagnosticsState.sessionLoaded = false;
  if (workerDiagnosticsState.workerStatus === 'loading' || workerDiagnosticsState.workerStatus === 'transcribing') {
    workerDiagnosticsState.workerStatus = 'idle';
  }
  for (const [, entry] of pendingRequests.entries()) {
    entry.reject(new Error('Talemodell-worker ble avsluttet'));
  }
  pendingRequests.clear();
}

/**
 * Forhåndslaster en allerede nedlastet NB-Whisper-modell fra Cache Storage inn i
 * WASM-worker-minnet (f.eks. idet opptaket starter), slik at transkripsjonen går
 * raskere når brukeren slipper mikrofonknappen. Starter aldri nettverksnedlasting
 * dersom modellen ikke allerede er markert som klar.
 *
 * @returns {Promise<void>}
 */
export function warmUpWhisperWorker() {
  if (!isWhisperModelReady() || workerWarmedUp || activeDownloadPromise) {
    return Promise.resolve();
  }
  if (activeWarmUpPromise) {
    return activeWarmUpPromise;
  }
  const activeVariant = getWhisperModelVariant(getActiveWhisperVariantId());
  getOrCreateWorker();
  if (workerDiagnosticsState.workerStatus !== 'transcribing') {
    updateWorkerDiagnostics({
      workerStatus: 'loading',
      workerId: workerGeneration,
      lastError: null,
    });
    console.info(`[Kryss Tale] workerStatus=loading (warmup, worker #${workerGeneration})`);
  }
  activeWarmUpPromise = sendWorkerRequest({
    type: 'preload',
    warmup: true,
    preferredDevice: activeVariant.device,
    modelVariant: activeVariant.id,
  }, {
    onLifecycle: (status) => {
      if (workerDiagnosticsState.workerStatus !== 'transcribing') {
        updateWorkerDiagnostics({ workerStatus: status, workerId: workerGeneration });
      }
    },
  })
    .then((res) => {
      workerWarmedUp = true;
      const existing = readStoredWhisperMeta();
      const threads = Number(res?.numThreads) || existing?.numThreads || 1;
      if (existing && existing.ready) {
        writeStoredWhisperMeta({
          ...existing,
          variantId: res?.variantId || activeVariant.id,
          device: res?.device || activeVariant.device,
          dtype: res?.dtype || activeVariant.dtypeLabel,
          numThreads: threads,
        });
      }
      if (workerDiagnosticsState.workerStatus !== 'transcribing') {
        updateWorkerDiagnostics({
          workerStatus: 'idle',
          workerId: workerGeneration,
          sessionLoaded: true,
          device: res?.device || activeVariant.device,
          dtype: res?.dtype || activeVariant.dtypeLabel,
          numThreads: threads,
          crossOriginIsolated: typeof res?.crossOriginIsolated === 'boolean'
            ? res.crossOriginIsolated
            : workerDiagnosticsState.crossOriginIsolated,
          hasSharedArrayBuffer: typeof res?.hasSharedArrayBuffer === 'boolean'
            ? res.hasSharedArrayBuffer
            : workerDiagnosticsState.hasSharedArrayBuffer,
        });
      }
      if (res?.device) {
        console.info(
          `[Kryss Tale] workerStatus=idle (warmup ferdig: ${res.device}${res.dtype ? `, ${res.dtype}` : ''}, ${threads} tråd(ar), ${res.warmupMs || 0} ms, worker #${workerGeneration})`
        );
      }
    })
    .catch((err) => {
      if (workerDiagnosticsState.workerStatus !== 'transcribing') {
        updateWorkerDiagnostics({
          workerStatus: 'error',
          lastError: err?.message || 'Warmup feila',
        });
      }
      // Ignorer forhåndslastingsfeil; vanlig transkripsjon vil håndtere eventuelle feil
    })
    .finally(() => {
      activeWarmUpPromise = null;
    });
  return activeWarmUpPromise;
}

/**
 * Laster ned og mellomlagrer éin spesifikk modellvariant av NB-Whisper i Cache Storage.
 * Terminerer alltid eksisterande worker før nedlasting slik at ein tidlegare feila sesjon
 * ikkje heng att.
 *
 * @param {string} variantId
 * @param {{ onProgress?: Function }} [options]
 * @returns {Promise<{ variantId: string, device: 'webgpu'|'wasm', dtype?: string, numThreads?: number, totalBytes: number, modelId: string }>}
 */
export function downloadWhisperModelVariant(variantId, options = {}) {
  if (activeDownloadPromise) {
    return activeDownloadPromise;
  }

  const variant = getWhisperModelVariant(variantId);
  terminateWhisperWorker();

  const onProgress = typeof options === 'function'
    ? options
    : (typeof options?.onProgress === 'function' ? options.onProgress : null);
  lastDownloadProgress = { percent: 0, loadedBytes: 0, totalBytes: 0, file: '', status: 'initiate' };
  activeDownloadVariantId = variant.id;
  getOrCreateWorker();
  updateWorkerDiagnostics({
    workerStatus: 'loading',
    workerId: workerGeneration,
    sessionLoaded: false,
    lastError: null,
  }, { notify: false });
  dispatchWhisperStatusChanged({ status: 'downloading', variantId: variant.id, workerStatus: 'loading' });

  activeDownloadPromise = sendWorkerRequest(
    {
      type: 'preload',
      warmup: false,
      preferredDevice: variant.device,
      modelVariant: variant.id,
    },
    { onProgress },
  )
    .then((res) => {
      const resolvedVariant = getWhisperModelVariant(res?.variantId || variant.id);
      writeActiveWhisperVariantId(resolvedVariant.id);
      const totalBytes = Number(res?.totalBytes) || lastDownloadProgress.totalBytes || 0;
      const meta = {
        ready: true,
        modelId: WHISPER_MODEL_ID,
        variantId: resolvedVariant.id,
        bytes: totalBytes,
        device: res?.device || resolvedVariant.device,
        dtype: res?.dtype || resolvedVariant.dtypeLabel,
        numThreads: Number(res?.numThreads) || 1,
        downloadedAt: new Date().toISOString(),
      };
      writeStoredWhisperMeta(meta);
      updateWorkerDiagnostics({
        workerStatus: 'idle',
        workerId: workerGeneration,
        sessionLoaded: true,
        device: meta.device,
        dtype: meta.dtype,
        numThreads: meta.numThreads,
        crossOriginIsolated: typeof res?.crossOriginIsolated === 'boolean'
          ? res.crossOriginIsolated
          : workerDiagnosticsState.crossOriginIsolated,
        hasSharedArrayBuffer: typeof res?.hasSharedArrayBuffer === 'boolean'
          ? res.hasSharedArrayBuffer
          : workerDiagnosticsState.hasSharedArrayBuffer,
        lastError: null,
      }, { notify: false });
      dispatchWhisperStatusChanged({ status: 'ready', ...meta, workerStatus: 'idle' });
      return {
        variantId: resolvedVariant.id,
        device: meta.device,
        dtype: meta.dtype,
        numThreads: meta.numThreads,
        totalBytes: meta.bytes,
        modelId: WHISPER_MODEL_ID,
      };
    })
    .catch((err) => {
      // Terminér workeren også ved nedlastingsfeil slik at ødelagt GPU/WASM-tilstand ikkje heng att
      terminateWhisperWorker();
      updateWorkerDiagnostics({
        workerStatus: 'error',
        sessionLoaded: false,
        lastError: err?.message || 'Nedlasting feila',
      }, { notify: false });
      dispatchWhisperStatusChanged({
        status: isWhisperModelReady() ? 'ready' : 'not_downloaded',
        variantId: variant.id,
        workerStatus: 'error',
        error: err?.message,
      });
      throw err;
    })
    .finally(() => {
      activeDownloadPromise = null;
      activeDownloadVariantId = null;
    });

  return activeDownloadPromise;
}

/**
 * Laster ned og mellomlagrer ONNX-modellen (onnx-community/nb-whisper-base-ONNX)
 * i bakgrunnen via Web Worker.
 *
 * @param {{ variantId?: string, onProgress?: Function }} [options]
 */
export function downloadWhisperModel(options = {}) {
  const variantId = (options && typeof options === 'object' && options.variantId)
    ? options.variantId
    : getActiveWhisperVariantId();
  return downloadWhisperModelVariant(variantId, options);
}

/**
 * Sletter éin spesifikk modellvariant frå Cache Storage.
 * Bevarer felles metadata-filer (config.json, tokenizer.json osv.) og delte .onnx-filer
 * dersom ein annan modellvariant framleis er lasta ned.
 * Terminerer workeren og byter automatisk til ein annan nedlasta modell dersom den aktive
 * modellen blir sletta (eller deaktiverer lokal Whisper viss ingen står att).
 *
 * @param {string} variantId
 * @param {{ cacheStorage?: CacheStorage|null }} [options]
 * @returns {Promise<{ deletedFiles: number, remainingVariantIds: string[], activeVariantId: string|null }>}
 */
export async function deleteWhisperModelVariant(variantId, options = {}) {
  const variant = getWhisperModelVariant(variantId);
  const currentActiveId = getActiveWhisperVariantId();

  if (workerInstance && (variant.id === currentActiveId)) {
    try {
      await Promise.race([
        sendWorkerRequest({ type: 'unload' }),
        new Promise((resolve) => setTimeout(resolve, 400)),
      ]);
    } catch {
      // Ignorer
    }
  }
  terminateWhisperWorker();

  const cacheStorage = options.cacheStorage !== undefined
    ? options.cacheStorage
    : (typeof caches !== 'undefined' ? caches : null);

  let deletedFiles = 0;
  let remainingVariants = [];

  if (cacheStorage && typeof cacheStorage.open === 'function') {
    try {
      const hasTransformers = typeof cacheStorage.has === 'function'
        ? await cacheStorage.has(TRANSFORMERS_CACHE_NAME)
        : true;
      if (hasTransformers) {
        const cache = await cacheStorage.open(TRANSFORMERS_CACHE_NAME);
        if (cache && typeof cache.keys === 'function' && typeof cache.delete === 'function') {
          const keys = await cache.keys();
          const modelEntries = [];
          for (const req of Array.isArray(keys) ? keys : []) {
            const url = typeof req === 'string' ? req : req?.url || '';
            if (!url.includes('nb-whisper-base-ONNX')) continue;
            modelEntries.push({ req, url, fileName: extractCacheFileName(url) });
          }

          // Finn kva andre variantar som framleis finst i cachen
          remainingVariants = WHISPER_MODEL_VARIANTS.filter((other) => (
            other.id !== variant.id &&
            modelEntries.some((e) => matchesAnyFile(e.url, e.fileName, other.detectFiles))
          ));

          if (remainingVariants.length === 0) {
            // Siste modell blir sletta — fjern alle filer inkludert felles metadata
            for (const entry of modelEntries) {
              const ok = await cache.delete(entry.req);
              if (ok) deletedFiles += 1;
            }
            if (typeof cacheStorage.delete === 'function') {
              await cacheStorage.delete(WHISPER_RUNTIME_CACHE_NAME);
            }
          } else {
            // Vern alle .onnx-filer som framleis blir brukte av andre nedlasta variantar,
            // og behald alle felles metadata-filer (.json osv.)
            const protectedOnnx = new Set();
            for (const rem of remainingVariants) {
              for (const f of rem.onnxFiles) protectedOnnx.add(f);
            }
            for (const entry of modelEntries) {
              const belongsToTarget = matchesAnyFile(entry.url, entry.fileName, variant.onnxFiles);
              const isProtected = matchesAnyFile(entry.url, entry.fileName, [...protectedOnnx]);
              if (belongsToTarget && !isProtected) {
                const ok = await cache.delete(entry.req);
                if (ok) deletedFiles += 1;
              }
            }
          }

          const remainingKeys = await cache.keys();
          if (Array.isArray(remainingKeys) && remainingKeys.length === 0 && typeof cacheStorage.delete === 'function') {
            await cacheStorage.delete(TRANSFORMERS_CACHE_NAME);
          }
        }
      }
    } catch {
      // Ignorer Cache API-feil
    }
  }

  let nextActiveVariantId = null;
  if (remainingVariants.length === 0) {
    writeStoredWhisperMeta(null);
    dispatchWhisperStatusChanged({
      status: 'not_downloaded',
      deletedVariantId: variant.id,
      deletedFiles,
    });
  } else if (variant.id === currentActiveId) {
    const preferredFallback = remainingVariants.find((v) => v.id === 'webgpu-fp32-q4') || remainingVariants[0];
    writeActiveWhisperVariantId(preferredFallback.id);
    nextActiveVariantId = preferredFallback.id;
    const existing = readStoredWhisperMeta();
    const nextMeta = {
      ready: true,
      modelId: WHISPER_MODEL_ID,
      variantId: preferredFallback.id,
      bytes: Number(existing?.bytes) || 0,
      device: preferredFallback.device,
      dtype: preferredFallback.dtypeLabel,
      numThreads: preferredFallback.device === 'wasm' ? (Number(existing?.numThreads) || 1) : 1,
      downloadedAt: existing?.downloadedAt || new Date().toISOString(),
    };
    writeStoredWhisperMeta(nextMeta);
    dispatchWhisperStatusChanged({
      status: 'ready',
      variantId: preferredFallback.id,
      deletedVariantId: variant.id,
      deletedFiles,
    });
  } else {
    nextActiveVariantId = currentActiveId;
    dispatchWhisperStatusChanged({
      status: 'ready',
      variantId: currentActiveId,
      deletedVariantId: variant.id,
      deletedFiles,
    });
  }

  return {
    deletedFiles,
    remainingVariantIds: remainingVariants.map((v) => v.id),
    activeVariantId: nextActiveVariantId,
  };
}

/**
 * Sletter alle mellomlagrede NB-Whisper-modellfiler fra nettleserens Cache Storage
 * og frigjør worker-minnet.
 *
 * @param {{ cacheStorage?: CacheStorage|null }} [options]
 * @returns {Promise<{ deletedFiles: number }>}
 */
export async function deleteWhisperModel(options = {}) {
  if (workerInstance) {
    try {
      await Promise.race([
        sendWorkerRequest({ type: 'unload' }),
        new Promise((resolve) => setTimeout(resolve, 400)),
      ]);
    } catch {
      // Ignorer
    }
  }
  terminateWhisperWorker();

  const cacheStorage = options.cacheStorage !== undefined
    ? options.cacheStorage
    : (typeof caches !== 'undefined' ? caches : null);

  let deletedFiles = 0;

  if (cacheStorage && typeof cacheStorage.open === 'function') {
    try {
      const hasTransformers = typeof cacheStorage.has === 'function'
        ? await cacheStorage.has(TRANSFORMERS_CACHE_NAME)
        : true;
      if (hasTransformers) {
        const cache = await cacheStorage.open(TRANSFORMERS_CACHE_NAME);
        if (cache && typeof cache.keys === 'function' && typeof cache.delete === 'function') {
          const keys = await cache.keys();
          for (const req of Array.isArray(keys) ? keys : []) {
            const url = typeof req === 'string' ? req : req?.url || '';
            if (url.includes('nb-whisper-base-ONNX')) {
              const ok = await cache.delete(req);
              if (ok) deletedFiles += 1;
            }
          }
          // Hvis cachen er helt tom etter sletting, fjern hele cachen
          const remaining = await cache.keys();
          if (Array.isArray(remaining) && remaining.length === 0 && typeof cacheStorage.delete === 'function') {
            await cacheStorage.delete(TRANSFORMERS_CACHE_NAME);
          }
        }
      }
      if (typeof cacheStorage.delete === 'function') {
        await cacheStorage.delete(WHISPER_RUNTIME_CACHE_NAME);
      }
    } catch {
      // Ignorer Cache API-feil
    }
  }

  writeStoredWhisperMeta(null);
  dispatchWhisperStatusChanged({ status: 'not_downloaded', deletedFiles });
  return { deletedFiles };
}

/**
 * Transkriberer en 16 kHz mono Float32Array med kontekst-bevisst prompting
 * i den dedikerte Web Workeren.
 *
 * @param {Float32Array} audioFloat32Array
 * @param {{
 *   mode?: 'species'|'locality',
 *   initialPrompt?: string,
 *   speciesSeedNames?: string[],
 *   localSpeciesNames?: string[],
 *   speciesGroup?: string,
 *   speciesGroups?: string[],
 *   groupName?: string,
 *   groupNames?: string[],
 *   month?: number,
 *   localities?: Array<string|{ name?: string }>,
 *   language?: string,
 *   task?: string,
 *   onProgress?: Function,
 * }} [options]
 * @returns {Promise<{ text: string, device: string, durationMs: number, initialPrompt: string }>}
 */
export async function transcribeAudioWithWhisper(audioFloat32Array, options = {}) {
  if (!(audioFloat32Array instanceof Float32Array) || audioFloat32Array.length === 0) {
    throw new Error('Ingen lyddata å transkribere');
  }

  const mode = options.mode === 'locality' ? 'locality' : 'species';
  const activeMonth = options.month ?? (new Date().getMonth() + 1);
  const speciesGroup = String(options.speciesGroup || '8').trim() || '8';
  const speciesGroups = Array.isArray(options.speciesGroups)
    ? [...new Set(options.speciesGroups.map((g) => String(g ?? '').trim()).filter(Boolean))]
    : undefined;
  const groupNames = Array.isArray(options.groupNames) ? options.groupNames : undefined;
  const initialPrompt = typeof options.initialPrompt === 'string' && options.initialPrompt.trim()
    ? options.initialPrompt.trim()
    : mode === 'locality'
      ? buildLocalityInitialPrompt(options.localities || [], 50, { speciesGroup, speciesGroups })
      : buildSpeciesInitialPrompt(options.speciesSeedNames || [], 50, {
          month: activeMonth,
          localSpeciesNames: options.localSpeciesNames || [],
          speciesGroup,
          speciesGroups,
          groupName: options.groupName || '',
          groupNames,
        });

  const isWasmFallbackRetry = Boolean(options._isWasmFallbackRetry);
  const activeVariant = isWasmFallbackRetry
    ? getWhisperModelVariant('wasm-q8')
    : getWhisperModelVariant(getActiveWhisperVariantId());
  const wasWorkerAlreadyCreated = Boolean(workerInstance);
  getOrCreateWorker();
  const currentWorkerId = workerGeneration;
  const attempt = (Number(workerDiagnosticsState.attemptCount) || 0) + 1;
  const startedWallAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const startedIso = new Date().toISOString();
  const wasSessionLoaded = Boolean(workerDiagnosticsState.sessionLoaded || workerWarmedUp);
  const initialStatus = wasSessionLoaded ? 'transcribing' : 'loading';

  const historyEntry = {
    attempt,
    workerId: currentWorkerId,
    status: initialStatus,
    sessionReused: wasSessionLoaded,
    durationMs: null,
    inferenceMs: null,
    startedAt: startedIso,
  };
  const nextHistory = [historyEntry, ...(workerDiagnosticsState.history || [])].slice(0, MAX_WORKER_DIAG_HISTORY);

  updateWorkerDiagnostics({
    workerStatus: initialStatus,
    workerId: currentWorkerId,
    workerReused: wasWorkerAlreadyCreated,
    attemptCount: attempt,
    device: activeVariant.device,
    dtype: activeVariant.dtypeLabel,
    lastError: null,
    history: nextHistory,
  });
  console.info(
    `[Kryss Tale] workerStatus=${initialStatus} (søk #${attempt}, worker #${currentWorkerId}${wasWorkerAlreadyCreated ? ' gjenbrukt' : ' ny'})`
  );

  // Kopier bufferen dersom den er delt, slik at overføring (transferable) aldri gjør kallet utrygt
  let audioCopy = new Float32Array(audioFloat32Array);
  const transferList = [audioCopy.buffer];

  const updateCurrentHistory = (patch) => {
    const updated = (workerDiagnosticsState.history || []).map((item) => (
      item.attempt === attempt && item.startedAt === startedIso
        ? { ...item, ...patch }
        : item
    ));
    return updated;
  };

  let res;
  try {
    const reqPromise = sendWorkerRequest(
      {
        type: 'transcribe',
        audio: audioCopy,
        options: {
          language: options.language || 'no',
          task: options.task || 'transcribe',
          initial_prompt: initialPrompt,
          mode,
          preferredDevice: activeVariant.device,
          preferredVariantId: activeVariant.id,
          delegateWasmFallback: activeVariant.device === 'webgpu' && !isWasmFallbackRetry,
        },
      },
      {
        onProgress: options.onProgress,
        onLifecycle: (status) => {
          updateWorkerDiagnostics({
            workerStatus: status,
            history: updateCurrentHistory({ status }),
          });
          console.info(`[Kryss Tale] workerStatus=${status} (søk #${attempt}, worker #${currentWorkerId})`);
        },
        transfer: transferList,
      },
    );
    audioCopy = null;
    res = await reqPromise;
  } catch (err) {
    audioCopy = null;
    const endedWallAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const elapsedWallMs = Math.max(0, Math.round(endedWallAt - startedWallAt));
    const errMsg = err?.message || String(err || 'Ukjend worker-feil');
    updateWorkerDiagnostics({
      workerStatus: 'error',
      lastDurationMs: elapsedWallMs,
      lastError: errMsg,
      history: updateCurrentHistory({
        status: 'error',
        durationMs: elapsedWallMs,
        error: errMsg,
      }),
    });
    console.warn(`[Kryss Tale] workerStatus=error (søk #${attempt}, worker #${currentWorkerId}, ${elapsedWallMs} ms): ${errMsg}`);
    throw err;
  }

  if (res?.fallbackToWasm && !isWasmFallbackRetry) {
    console.warn('[Kryss Tale] Terminerer WebGPU-worker og startar fersk worker med WASM q8.');
    terminateWhisperWorker();
    return transcribeAudioWithWhisper(audioFloat32Array, {
      ...options,
      initialPrompt,
      _isWasmFallbackRetry: true,
    });
  }

  const endedWallAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const wallDurationMs = Math.max(0, Math.round(endedWallAt - startedWallAt));
  const inferenceMs = Number(res?.durationMs) || 0;
  const sessionReused = typeof res?.sessionReused === 'boolean' ? res.sessionReused : wasSessionLoaded;

  const result = {
    text: String(res?.text || '').trim(),
    device: res?.device || activeVariant.device,
    dtype: res?.dtype || activeVariant.dtypeLabel,
    numThreads: Number(res?.numThreads) || 1,
    durationMs: inferenceMs,
    wallDurationMs,
    workerId: currentWorkerId,
    workerReused: wasWorkerAlreadyCreated,
    sessionReused,
    initialPrompt,
  };

  workerWarmedUp = true;
  updateWorkerDiagnostics({
    workerStatus: 'idle',
    workerId: currentWorkerId,
    workerReused: wasWorkerAlreadyCreated,
    sessionLoaded: true,
    lastDurationMs: wallDurationMs,
    lastInferenceMs: inferenceMs,
    lastError: null,
    device: result.device,
    dtype: result.dtype,
    numThreads: result.numThreads,
    crossOriginIsolated: typeof res?.crossOriginIsolated === 'boolean'
      ? res.crossOriginIsolated
      : workerDiagnosticsState.crossOriginIsolated,
    hasSharedArrayBuffer: typeof res?.hasSharedArrayBuffer === 'boolean'
      ? res.hasSharedArrayBuffer
      : workerDiagnosticsState.hasSharedArrayBuffer,
    history: updateCurrentHistory({
      status: 'idle',
      sessionReused,
      durationMs: wallDurationMs,
      inferenceMs,
    }),
  });
  console.info(
    `[Kryss Tale] workerStatus=idle (søk #${attempt}, worker #${currentWorkerId}, ${wallDurationMs} ms, inferens ${inferenceMs} ms, økt=${sessionReused ? 'gjenbrukt' : 'ny'})`
  );

  writeLastWhisperDiagnostics({
    device: result.device,
    dtype: result.dtype,
    numThreads: result.numThreads,
    durationMs: result.durationMs,
    wallDurationMs: result.wallDurationMs,
    workerId: currentWorkerId,
    sessionReused,
    rawText: result.text,
  });

  return result;
}
