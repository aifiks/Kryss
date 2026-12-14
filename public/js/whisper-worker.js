/**
 * Dedikert Web Worker for offline norsk talegjenkjenning med Transformers.js v3+
 * og Nasjonalbibliotekets kvantiserte Whisper-modell (onnx-community/nb-whisper-base-ONNX).
 *
 * Kjører i egen tråd slik at hovedtråden/UI aldri fryser under nedlasting,
 * modell-initiering eller transkripsjon.
 */

const MODEL_ID = 'onnx-community/nb-whisper-base-ONNX';
const TRANSFORMERS_CDN_URL = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3/dist/transformers.min.js';

/** @type {any} */
let transformersModule = null;
/** @type {any} */
let transcriberPromise = null;
/** @type {any} */
let transcriberInstance = null;
/** @type {'webgpu'|'wasm'|null} */
let activeDevice = null;

/**
 * Sporer nedlastede og totale byte på tvers av alle modellfiler for en jevn,
 * samlet fremdriftslinje (prosent + MB).
 * @type {Map<string, { loaded: number, total: number, done: boolean }>}
 */
const fileProgressMap = new Map();

/**
 * Laster @huggingface/transformers dynamisk (ES-modul fra CDN, mellomlagret av SW).
 * @returns {Promise<any>}
 */
async function loadTransformers() {
  if (transformersModule) return transformersModule;
  const mod = await import(TRANSFORMERS_CDN_URL);
  if (mod && mod.env) {
    mod.env.allowLocalModels = false;
    mod.env.useBrowserCache = true;
    // Bruk én WASM-tråd når SharedArrayBuffer ikke er tilgjengelig (unngår feil/forsinkelse)
    if (mod.env.backends?.onnx?.wasm) {
      const canMultiThread = typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated;
      if (!canMultiThread) {
        mod.env.backends.onnx.wasm.numThreads = 1;
      }
    }
  }
  transformersModule = mod;
  return mod;
}

/**
 * Raske og løkkesikre dekodingsvalg tilpasset korte fugle- og stedsnavn (1–5 ord).
 * Begrenser maks antall nye tokens (24 i stedet for Whisper sin standard 448)
 * og hindrer repetisjonsløkker ved svak tale/hvisking.
 */
export const WHISPER_DECODE_OPTIONS = Object.freeze({
  max_new_tokens: 24,
  num_beams: 1,
  no_repeat_ngram_size: 3,
  condition_on_previous_text: false,
  return_timestamps: false,
});

/**
 * Oppdager degenerert Whisper-utdata som kun består av tegnsetting/symboler
 * (f.eks. «!!!!!!!!!!» eller «......») eller lange repetisjoner av ett tegn.
 *
 * @param {string} text
 * @returns {boolean}
 */
export function isDegenerateTranscript(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return true;
  if (/^(?:\[[^\]]+\]|\([^)]+\))(?:\s*(?:\[[^\]]+\]|\([^)]+\)))*$/.test(trimmed)) return true;
  const letters = trimmed.match(/[\p{L}\p{N}]/gu);
  if (!letters || letters.length === 0) return true;
  if (/(.)\1{5,}/u.test(trimmed)) return true;
  const nonWord = trimmed.replace(/[\p{L}\p{N}\s-]/gu, '');
  if (trimmed.length >= 6 && nonWord.length > letters.length) return true;
  return false;
}

/**
 * Beregner aggregert nedlastingsfremdrift på tvers av alle filer i modellen.
 * @param {any} progressEvent
 * @returns {{ status: string, file: string, percent: number, loadedBytes: number, totalBytes: number }}
 */
function aggregateProgress(progressEvent) {
  const status = String(progressEvent?.status || 'progress');
  const file = String(progressEvent?.file || progressEvent?.name || '');

  if (file) {
    const prev = fileProgressMap.get(file) || { loaded: 0, total: 0, done: false };
    const total = Number.isFinite(progressEvent?.total) && progressEvent.total > 0
      ? progressEvent.total
      : prev.total;
    let loaded = Number.isFinite(progressEvent?.loaded) && progressEvent.loaded >= 0
      ? progressEvent.loaded
      : prev.loaded;
    const done = status === 'done' || status === 'ready';
    if (done && total > 0) {
      loaded = total;
    }
    fileProgressMap.set(file, { loaded, total, done });
  }

  let loadedBytes = 0;
  let totalBytes = 0;
  for (const entry of fileProgressMap.values()) {
    loadedBytes += entry.loaded;
    totalBytes += entry.total;
  }

  let percent = 0;
  if (totalBytes > 0) {
    percent = Math.min(100, Math.max(0, Math.round((loadedBytes / totalBytes) * 100)));
  } else if (Number.isFinite(progressEvent?.progress)) {
    percent = Math.min(100, Math.max(0, Math.round(progressEvent.progress)));
  }

  return {
    status,
    file,
    percent,
    loadedBytes,
    totalBytes,
  };
}

/**
 * Initialiserer ASR-pipelinen med q8-kvantisering på WASM (CPU SIMD).
 *
 * Kjør alltid q8 på WASM fremfor WebGPU: ONNX Runtime WebGPU med q8-kvantisert
 * Whisper-dekoder kan produsere NaN-logits som dekodes som token-ID 0 («!»)
 * i opptil 448 steg uten å kaste feil.
 *
 * @param {(info: { status: string, file: string, percent: number, loadedBytes: number, totalBytes: number }) => void} [onProgress]
 * @returns {Promise<{ transcriber: any, device: 'wasm', totalBytes: number }>}
 */
async function ensureTranscriber(onProgress) {
  if (transcriberInstance) {
    let totalBytes = 0;
    for (const entry of fileProgressMap.values()) totalBytes += entry.total || entry.loaded;
    return {
      transcriber: transcriberInstance,
      device: activeDevice || 'wasm',
      totalBytes,
    };
  }

  if (transcriberPromise) {
    return transcriberPromise;
  }

  transcriberPromise = (async () => {
    fileProgressMap.clear();
    const { pipeline } = await loadTransformers();

    const progressCallback = (progress) => {
      const aggregated = aggregateProgress(progress);
      if (typeof onProgress === 'function') {
        onProgress(aggregated);
      }
    };

    const instance = await pipeline(
      'automatic-speech-recognition',
      MODEL_ID,
      {
        dtype: 'q8',
        device: 'wasm',
        progress_callback: progressCallback,
      },
    );

    transcriberInstance = instance;
    activeDevice = 'wasm';

    let totalBytes = 0;
    for (const entry of fileProgressMap.values()) {
      totalBytes += entry.total || entry.loaded;
    }

    return { transcriber: instance, device: 'wasm', totalBytes };
  })().catch((err) => {
    transcriberPromise = null;
    transcriberInstance = null;
    activeDevice = null;
    throw err;
  });

  return transcriberPromise;
}

/**
 * Bygger transkripsjonsvalg for NB-Whisper med kontekst-bias (initial_prompt / prompt_ids)
 * og løkkesikre dekodingsparametre for korte fugle- og lokalitetsnavn.
 * @param {any} transcriber
 * @param {{ language?: string, task?: string, initial_prompt?: string }} options
 */
export function buildWhisperOptions(transcriber, options = {}) {
  const base = {
    ...WHISPER_DECODE_OPTIONS,
    language: options.language || 'no',
    task: options.task || 'transcribe',
  };

  const promptText = typeof options.initial_prompt === 'string' ? options.initial_prompt.trim() : '';
  if (!promptText) {
    return { primary: base, fallback: base };
  }

  const primary = { ...base };
  // Transformers.js v3 støtter prompt_ids via tokenizer.get_prompt_ids() eller initial_prompt
  try {
    if (transcriber?.tokenizer && typeof transcriber.tokenizer.get_prompt_ids === 'function') {
      const promptIds = transcriber.tokenizer.get_prompt_ids(promptText);
      if (promptIds && promptIds.length > 0) {
        // Hold oss godt innenfor Whispers 224-token-grense for prompt
        primary.prompt_ids = promptIds.length > 200 ? promptIds.slice(0, 200) : promptIds;
      }
    } else {
      primary.initial_prompt = promptText;
    }
  } catch {
    primary.initial_prompt = promptText;
  }

  return { primary, fallback: base };
}

function extractTranscriptText(output) {
  const raw = typeof output === 'string'
    ? output
    : String(output?.text || '');
  return raw
    .replace(/^[\s.,!?;:…"'«»]+/g, '')
    .replace(/[\s.,!?;:…"'«»]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Kjører transkripsjon på en 16 kHz mono Float32Array.
 * @param {Float32Array} audio
 * @param {{ language?: string, task?: string, initial_prompt?: string }} [options]
 */
async function runTranscription(audio, options = {}, onProgress) {
  if (!(audio instanceof Float32Array) || audio.length === 0) {
    throw new Error('Ugyldig lydbuffer for transkripsjon');
  }

  const { transcriber, device } = await ensureTranscriber(onProgress);
  const { primary, fallback } = buildWhisperOptions(transcriber, options);

  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  let text = '';
  try {
    const output = await transcriber(audio, primary);
    text = extractTranscriptText(output);
  } catch (err) {
    // Hvis prompt_ids/initial_prompt ikke støttes av en spesifikk runtime-versjon, prøv uten prompt
    if (primary !== fallback) {
      const retryOutput = await transcriber(audio, fallback);
      text = extractTranscriptText(retryOutput);
    } else {
      throw err;
    }
  }

  // Hvis kontekst-prompt ga tom eller degenerert utdata (f.eks. «!!!!!»), prøv én gang uten prompt
  if (isDegenerateTranscript(text) && primary !== fallback) {
    try {
      const retryOutput = await transcriber(audio, fallback);
      text = extractTranscriptText(retryOutput);
    } catch {
      // Behold opprinnelig utdata og filtrer under
    }
  }

  if (isDegenerateTranscript(text)) {
    text = '';
  }

  const endedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();

  return {
    text,
    device,
    durationMs: Math.max(0, Math.round(endedAt - startedAt)),
  };
}

/**
 * Frigjør modell fra worker-minnet (brukes før sletting av cache).
 */
async function unloadTranscriber() {
  const inst = transcriberInstance;
  transcriberInstance = null;
  transcriberPromise = null;
  activeDevice = null;
  fileProgressMap.clear();
  if (inst && typeof inst.dispose === 'function') {
    try {
      await inst.dispose();
    } catch {
      // Ignorer oppryddingsfeil
    }
  }
}

if (typeof self !== 'undefined' && typeof self.addEventListener === 'function') {
  self.addEventListener('message', async (event) => {
    const msg = event?.data;
    if (!msg || typeof msg !== 'object') return;
    const { id, type } = msg;

    const postProgress = (progress) => {
      self.postMessage({ id, type: 'progress', ...progress });
    };

    try {
      if (type === 'status') {
        self.postMessage({
          id,
          type: 'status',
          loaded: Boolean(transcriberInstance),
          device: activeDevice,
          modelId: MODEL_ID,
        });
        return;
      }

      if (type === 'preload') {
        const { device, totalBytes } = await ensureTranscriber(postProgress);
        self.postMessage({
          id,
          type: 'ready',
          device,
          totalBytes,
          modelId: MODEL_ID,
        });
        return;
      }

      if (type === 'transcribe') {
        const audio = msg.audio instanceof Float32Array
          ? msg.audio
          : new Float32Array(msg.audio || []);
        const result = await runTranscription(audio, msg.options || {}, postProgress);
        self.postMessage({
          id,
          type: 'result',
          ...result,
        });
        return;
      }

      if (type === 'unload') {
        await unloadTranscriber();
        self.postMessage({ id, type: 'unloaded' });
        return;
      }

      self.postMessage({ id, type: 'error', error: `Ukjent worker-kommando: ${String(type)}` });
    } catch (err) {
      self.postMessage({
        id,
        type: 'error',
        error: err?.message || String(err || 'Ukjent feil i talemodell-worker'),
      });
    }
  });
}
