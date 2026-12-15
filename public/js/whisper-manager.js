/**
 * Hovedtråd-klient og livssyklusstyring for offline NB-Whisper talemodell.
 *
 * Håndterer:
 * - Kommunikasjon med Web Worker (/js/whisper-worker.js) uten å blokkere UI
 * - Nedlasting, fremdriftssporing (prosent + MB), statuslagring og sletting fra Cache Storage
 * - Kontekst-prompting for Modus A (fuglearter/underarter) og Modus B (lokaliteter/stedsnavn)
 */

import { buildSeasonalSpeciesSeedNames } from './species-phenology.js?v=v1.75.25';

export const WHISPER_MODEL_ID = 'onnx-community/nb-whisper-base-ONNX';
export const WHISPER_STORAGE_KEY = 'kryss_whisper_model_v1';
export const WHISPER_BACKEND_KEY = 'kryss_whisper_backend_v1';
export const WHISPER_DIAG_KEY = 'kryss_whisper_last_diag_v1';
export const TRANSFORMERS_CACHE_NAME = 'transformers-cache';
export const WHISPER_RUNTIME_CACHE_NAME = 'kryss-whisper-runtime-v1';
export const WHISPER_APPROX_SIZE_MB = 180;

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
 * brukes kun artsgruppens egne navn (aldri fuglenavn).
 *
 * @param {string[] | { month?: number, extraNames?: string[], localSpeciesNames?: string[], maxNames?: number, speciesGroup?: string, groupName?: string }} [extraNames]
 * @param {number} [maxNames=50]
 * @param {{ month?: number, localSpeciesNames?: string[], speciesGroup?: string, groupName?: string }} [options]
 * @returns {string}
 */
export function buildSpeciesInitialPrompt(extraNames = [], maxNames = 50, options = {}) {
  const isOptionsObj = extraNames && !Array.isArray(extraNames) && typeof extraNames === 'object';
  const resolvedExtra = isOptionsObj ? (extraNames.extraNames || []) : (Array.isArray(extraNames) ? extraNames : []);
  const resolvedMax = isOptionsObj ? (extraNames.maxNames ?? 50) : maxNames;
  const resolvedMonth = isOptionsObj ? extraNames.month : options?.month;
  const localSpeciesNames = isOptionsObj ? (extraNames.localSpeciesNames || []) : (options?.localSpeciesNames || []);
  const speciesGroup = String((isOptionsObj ? extraNames.speciesGroup : options?.speciesGroup) || '8').trim() || '8';
  const groupName = String((isOptionsObj ? extraNames.groupName : options?.groupName) || '').trim();

  const cap = Math.max(1, Math.min(55, Number(resolvedMax) || 50));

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
 * @param {{ speciesGroup?: string }} [options]
 * @returns {string}
 */
export function buildLocalityInitialPrompt(localities = [], maxNames = 50, options = {}) {
  const seen = new Set();
  const names = [];
  const cap = Math.max(1, Math.min(55, Number(maxNames) || 50));
  const speciesGroup = String(options?.speciesGroup || '8').trim() || '8';
  const locPrefix = speciesGroup === '8'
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
 * Returnerer føretrekt talemotor ('wasm' som standard, eller 'webgpu').
 * @returns {'wasm'|'webgpu'}
 */
export function getPreferredWhisperBackend() {
  try {
    if (typeof localStorage === 'undefined') return 'wasm';
    return localStorage.getItem(WHISPER_BACKEND_KEY) === 'webgpu' ? 'webgpu' : 'wasm';
  } catch {
    return 'wasm';
  }
}

/**
 * Lagrar føretrekt talemotor og nullstiller workeren slik at neste bruk (eller warmup)
 * lastar inn med den nye motoren.
 * @param {'wasm'|'webgpu'} backend
 * @returns {'wasm'|'webgpu'}
 */
export function setPreferredWhisperBackend(backend) {
  const chosen = backend === 'webgpu' ? 'webgpu' : 'wasm';
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(WHISPER_BACKEND_KEY, chosen);
    }
  } catch {
    // Ignorer localStorage-feil
  }
  terminateWhisperWorker();
  const existing = readStoredWhisperMeta();
  if (existing && existing.ready) {
    writeStoredWhisperMeta({
      ...existing,
      device: chosen,
      dtype: chosen === 'webgpu' ? 'fp32/q4' : 'q8',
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

/**
 * Kontrollerer faktisk tilstedeværelse og størrelse på modellfilene i Cache Storage.
 * @param {{ cacheStorage?: CacheStorage|null }} [options]
 * @returns {Promise<{ status: 'not_downloaded'|'downloading'|'ready', cachedBytes: number, fileCount: number, device: string|null, downloadedAt: string|null }>}
 */
export async function getWhisperModelStatus(options = {}) {
  if (activeDownloadPromise) {
    return {
      status: 'downloading',
      cachedBytes: lastDownloadProgress.loadedBytes,
      fileCount: 0,
      device: null,
      downloadedAt: null,
    };
  }

  const meta = readStoredWhisperMeta();
  const cacheStorage = options.cacheStorage !== undefined
    ? options.cacheStorage
    : (typeof caches !== 'undefined' ? caches : null);

  let fileCount = 0;
  let cachedBytes = 0;

  if (cacheStorage && typeof cacheStorage.open === 'function') {
    try {
      const hasCache = typeof cacheStorage.has === 'function'
        ? await cacheStorage.has(TRANSFORMERS_CACHE_NAME)
        : true;
      if (hasCache) {
        const cache = await cacheStorage.open(TRANSFORMERS_CACHE_NAME);
        if (cache && typeof cache.keys === 'function') {
          const requests = await cache.keys();
          const modelRequests = (Array.isArray(requests) ? requests : []).filter((req) => {
            const url = typeof req === 'string' ? req : req?.url || '';
            return url.includes('nb-whisper-base-ONNX');
          });
          fileCount = modelRequests.length;
          for (const req of modelRequests) {
            try {
              const resp = await cache.match(req);
              if (!resp) continue;
              const cl = Number(resp.headers?.get?.('content-length'));
              if (Number.isFinite(cl) && cl > 0) {
                cachedBytes += cl;
              }
            } catch {
              // Ignorer enkeltfil-feil
            }
          }
        }
      }
    } catch {
      // Fall tilbake til lagret metadata hvis Cache API ikke er tilgjengelig
    }
  }

  const readyByMeta = Boolean(meta && meta.ready === true && meta.modelId === WHISPER_MODEL_ID);
  // Hvis Cache Storage er tilgjengelig og vi har meta, verifiser at cache ikke er blitt tømt av OS-et
  // (hvis cacheStorage støtter keys og returnerer 0 filer mens cache ikke fantes, stol kun på meta når cacheStorage mangler)
  const verifiedReady = readyByMeta && (fileCount > 0 || !cacheStorage);
  if (readyByMeta && cacheStorage && fileCount === 0) {
    // OS-et har ryddet cachen — oppdater lokal status slik at brukeren kan laste ned på nytt
    writeStoredWhisperMeta(null);
  }

  return {
    status: verifiedReady ? 'ready' : 'not_downloaded',
    ready: verifiedReady,
    cachedBytes: cachedBytes || (verifiedReady ? Number(meta?.bytes) || 0 : 0),
    fileCount,
    device: verifiedReady ? (meta?.device || null) : null,
    dtype: verifiedReady ? (meta?.dtype || null) : null,
    numThreads: verifiedReady ? (Number(meta?.numThreads) || 1) : 1,
    downloadedAt: verifiedReady ? (meta?.downloadedAt || null) : null,
  };
}

// ------------------------------------------------------------------
// Worker-klient (singleton per sideøkt)
// ------------------------------------------------------------------

/** @type {Worker|null} */
let workerInstance = null;
let nextRequestId = 1;
/** @type {Map<number, { resolve: Function, reject: Function, onProgress?: Function }>} */
const pendingRequests = new Map();
/** @type {Promise<any>|null} */
let activeDownloadPromise = null;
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

  const handleMessage = (event) => {
    const msg = event?.data;
    if (!msg || typeof msg !== 'object') return;
    const entry = pendingRequests.get(msg.id);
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
  };

  if (typeof workerInstance.addEventListener === 'function') {
    workerInstance.addEventListener('message', handleMessage);
    workerInstance.addEventListener('error', handleError);
  } else {
    workerInstance.onmessage = handleMessage;
    workerInstance.onerror = handleError;
  }

  return workerInstance;
}

function sendWorkerRequest(payload, { onProgress, transfer } = {}) {
  const worker = getOrCreateWorker();
  const id = nextRequestId++;
  return new Promise((resolve, reject) => {
    pendingRequests.set(id, { resolve, reject, onProgress });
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
  activeWarmUpPromise = null;
  workerWarmedUp = false;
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
  const preferredDevice = getPreferredWhisperBackend();
  activeWarmUpPromise = sendWorkerRequest({ type: 'preload', warmup: true, preferredDevice })
    .then((res) => {
      workerWarmedUp = true;
      const existing = readStoredWhisperMeta();
      if (existing && existing.ready) {
        writeStoredWhisperMeta({
          ...existing,
          device: res?.device || existing.device || 'wasm',
          dtype: res?.dtype || existing.dtype || null,
          numThreads: Number(res?.numThreads) || existing.numThreads || 1,
        });
      }
      if (res?.device) {
        console.info(
          `[Kryss Tale] Warmup ferdig (${res.device}${res.dtype ? `, ${res.dtype}` : ''}, ${res.numThreads || 1} tråd(ar), ${res.warmupMs || 0} ms)`
        );
      }
    })
    .catch(() => {
      // Ignorer forhåndslastingsfeil; vanlig transkripsjon vil håndtere eventuelle feil
    })
    .finally(() => {
      activeWarmUpPromise = null;
    });
  return activeWarmUpPromise;
}

/**
 * Laster ned og mellomlagrer ONNX-modellen (onnx-community/nb-whisper-base-ONNX)
 * i bakgrunnen via Web Worker.
 *
 * @param {{ onProgress?: (p: { percent: number, loadedBytes: number, totalBytes: number, loadedMB: string, totalMB: string, file: string, status: string }) => void }} [options]
 * @returns {Promise<{ device: 'webgpu'|'wasm', dtype?: string, numThreads?: number, totalBytes: number, modelId: string }>}
 */
export function downloadWhisperModel(options = {}) {
  if (activeDownloadPromise) {
    return activeDownloadPromise;
  }

  const onProgress = typeof options === 'function'
    ? options
    : (typeof options?.onProgress === 'function' ? options.onProgress : null);
  lastDownloadProgress = { percent: 0, loadedBytes: 0, totalBytes: 0, file: '', status: 'initiate' };
  dispatchWhisperStatusChanged({ status: 'downloading' });

  const preferredDevice = getPreferredWhisperBackend();
  activeDownloadPromise = sendWorkerRequest({ type: 'preload', warmup: false, preferredDevice }, { onProgress })
    .then((res) => {
      const totalBytes = Number(res?.totalBytes) || lastDownloadProgress.totalBytes || 0;
      const meta = {
        ready: true,
        modelId: WHISPER_MODEL_ID,
        bytes: totalBytes,
        device: res?.device || 'wasm',
        dtype: res?.dtype || null,
        numThreads: Number(res?.numThreads) || 1,
        downloadedAt: new Date().toISOString(),
      };
      writeStoredWhisperMeta(meta);
      dispatchWhisperStatusChanged({ status: 'ready', ...meta });
      return {
        device: meta.device,
        dtype: meta.dtype,
        numThreads: meta.numThreads,
        totalBytes: meta.bytes,
        modelId: WHISPER_MODEL_ID,
      };
    })
    .catch((err) => {
      dispatchWhisperStatusChanged({ status: 'not_downloaded', error: err?.message });
      throw err;
    })
    .finally(() => {
      activeDownloadPromise = null;
    });

  return activeDownloadPromise;
}

/**
 * Sletter mellomlagrede NB-Whisper-modellfiler fra nettleserens Cache Storage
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
 *   groupName?: string,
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
  const initialPrompt = typeof options.initialPrompt === 'string' && options.initialPrompt.trim()
    ? options.initialPrompt.trim()
    : mode === 'locality'
      ? buildLocalityInitialPrompt(options.localities || [], 50, { speciesGroup })
      : buildSpeciesInitialPrompt(options.speciesSeedNames || [], 50, {
          month: activeMonth,
          localSpeciesNames: options.localSpeciesNames || [],
          speciesGroup,
          groupName: options.groupName || '',
        });

  // Kopier bufferen dersom den er delt, slik at overføring (transferable) aldri gjør kallet utrygt
  const audioCopy = new Float32Array(audioFloat32Array);

  const preferredDevice = getPreferredWhisperBackend();
  const res = await sendWorkerRequest(
    {
      type: 'transcribe',
      audio: audioCopy,
      options: {
        language: options.language || 'no',
        task: options.task || 'transcribe',
        initial_prompt: initialPrompt,
        mode,
        preferredDevice,
      },
    },
    {
      onProgress: options.onProgress,
      transfer: [audioCopy.buffer],
    },
  );

  const result = {
    text: String(res?.text || '').trim(),
    device: res?.device || 'wasm',
    dtype: res?.dtype || 'q8',
    numThreads: Number(res?.numThreads) || 1,
    durationMs: Number(res?.durationMs) || 0,
    initialPrompt,
  };

  writeLastWhisperDiagnostics({
    device: result.device,
    dtype: result.dtype,
    numThreads: result.numThreads,
    durationMs: result.durationMs,
    rawText: result.text,
  });

  return result;
}
