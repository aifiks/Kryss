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
  }
  transformersModule = mod;
  return mod;
}

/**
 * Sjekker om WebGPU er tilgjengelig og kan åpne en adapter i denne workeren.
 * @returns {Promise<boolean>}
 */
async function hasUsableWebGPU() {
  try {
    if (typeof navigator === 'undefined' || !navigator.gpu || typeof navigator.gpu.requestAdapter !== 'function') {
      return false;
    }
    const adapter = await navigator.gpu.requestAdapter();
    return Boolean(adapter);
  } catch {
    return false;
  }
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
 * Initialiserer ASR-pipelinen med q8-kvantisering. Prøver WebGPU først hvis støttet,
 * og faller automatisk tilbake til WASM ved feil.
 *
 * @param {(info: { status: string, file: string, percent: number, loadedBytes: number, totalBytes: number }) => void} [onProgress]
 * @returns {Promise<{ transcriber: any, device: 'webgpu'|'wasm', totalBytes: number }>}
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

    const tryDevice = async (device) => {
      return pipeline(
        'automatic-speech-recognition',
        MODEL_ID,
        {
          dtype: 'q8',
          device,
          progress_callback: progressCallback,
        },
      );
    };

    let device = 'wasm';
    let instance = null;

    if (await hasUsableWebGPU()) {
      try {
        instance = await tryDevice('webgpu');
        device = 'webgpu';
      } catch {
        // Automatisk fallback til WASM dersom WebGPU feiler under lasting/kompilering
        instance = null;
      }
    }

    if (!instance) {
      instance = await tryDevice('wasm');
      device = 'wasm';
    }

    transcriberInstance = instance;
    activeDevice = device;

    let totalBytes = 0;
    for (const entry of fileProgressMap.values()) {
      totalBytes += entry.total || entry.loaded;
    }

    return { transcriber: instance, device, totalBytes };
  })().catch((err) => {
    transcriberPromise = null;
    transcriberInstance = null;
    activeDevice = null;
    throw err;
  });

  return transcriberPromise;
}

/**
 * Bygger transkripsjonsvalg for NB-Whisper med kontekst-bias (initial_prompt / prompt_ids).
 * @param {any} transcriber
 * @param {{ language?: string, task?: string, initial_prompt?: string }} options
 */
function buildWhisperOptions(transcriber, options = {}) {
  const base = {
    language: options.language || 'no',
    task: options.task || 'transcribe',
    return_timestamps: false,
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
        primary.prompt_ids = promptIds;
      }
    } else {
      primary.initial_prompt = promptText;
    }
  } catch {
    primary.initial_prompt = promptText;
  }

  return { primary, fallback: base };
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
  let output;
  try {
    output = await transcriber(audio, primary);
  } catch (err) {
    // Hvis prompt_ids/initial_prompt ikke støttes av en spesifikk runtime-versjon, prøv uten prompt
    if (primary !== fallback) {
      output = await transcriber(audio, fallback);
    } else {
      throw err;
    }
  }
  const endedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();

  const text = typeof output === 'string'
    ? output.trim()
    : String(output?.text || '').trim();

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
