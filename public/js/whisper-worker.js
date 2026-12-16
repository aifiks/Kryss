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
/** @type {string|null} */
let activeDtype = null;
/** @type {string|null} */
let activeVariantId = null;
/** @type {number} */
let activeNumThreads = 1;
/** @type {boolean} */
let warmedUp = false;

/**
 * Sporer nedlastede og totale byte på tvers av alle modellfiler for en jevn,
 * samlet fremdriftslinje (prosent + MB).
 * @type {Map<string, { loaded: number, total: number, done: boolean }>}
 */
const fileProgressMap = new Map();

/**
 * Sjekkar om WebGPU er tilgjengeleg og om GPU-adapteret støttar shader-f16.
 * @returns {Promise<{ supported: boolean, shaderF16: boolean }>}
 */
async function detectWebGpuCapabilities() {
  try {
    if (typeof navigator === 'undefined' || !navigator.gpu || typeof navigator.gpu.requestAdapter !== 'function') {
      return { supported: false, shaderF16: false };
    }
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) {
      return { supported: false, shaderF16: false };
    }
    const shaderF16 = Boolean(
      adapter.features &&
      typeof adapter.features.has === 'function' &&
      adapter.features.has('shader-f16')
    );
    return { supported: true, shaderF16 };
  } catch {
    return { supported: false, shaderF16: false };
  }
}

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
    const canMultiThread = typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated;
    const hw = typeof navigator !== 'undefined' ? (Number(navigator.hardwareConcurrency) || 4) : 1;
    const numThreads = canMultiThread ? Math.max(1, Math.min(4, hw)) : 1;
    activeNumThreads = numThreads;
    if (mod.env.backends?.onnx?.wasm) {
      mod.env.backends.onnx.wasm.numThreads = numThreads;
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
 * Formaterer dtype (streng eller per-modell-objekt) til lesbar tekst.
 * @param {string | Record<string, string> | null} dtype
 * @returns {string}
 */
function formatDtypeLabel(dtype) {
  if (!dtype) return 'q8';
  if (typeof dtype === 'string') return dtype;
  const enc = dtype.encoder_model || 'fp32';
  const dec = dtype.decoder_model_merged || dtype.decoder_model || 'q4';
  return enc === dec ? enc : `${enc}/${dec}`;
}

/**
 * Initialiserer ASR-pipelinen.
 * Standard er alltid CPU (WASM q8 med multithreading når crossOriginIsolated === true).
 * Dersom brukaren manuelt vel 'webgpu' i innstillingane, blir WebGPU brukt med
 * fp32 på encoder og q4 på decoder (aldri fp16, som gir numerisk overflow på
 * Adreno/Apple GPU), med automatisk fallback til WASM q8.
 *
 * @param {(info: { status: string, file: string, percent: number, loadedBytes: number, totalBytes: number }) => void} [onProgress]
 * @param {'wasm'|'webgpu'} [preferredDevice='wasm']
 * @returns {Promise<{ transcriber: any, device: 'webgpu'|'wasm', dtype: string, numThreads: number, totalBytes: number }>}
 */
async function ensureTranscriber(onProgress, preferredDevice = 'wasm', preferredVariantId = '') {
  const wantedVariant = preferredVariantId || (preferredDevice === 'webgpu' ? 'webgpu-fp32-q4' : 'wasm-q8');
  const wantedDevice = wantedVariant.startsWith('webgpu') ? 'webgpu' : 'wasm';

  if (transcriberInstance && activeVariantId === wantedVariant) {
    let totalBytes = 0;
    for (const entry of fileProgressMap.values()) totalBytes += entry.total || entry.loaded;
    return {
      transcriber: transcriberInstance,
      device: activeDevice || 'wasm',
      dtype: activeDtype || 'q8',
      variantId: activeVariantId,
      numThreads: activeNumThreads,
      totalBytes,
    };
  }

  if (transcriberInstance && activeVariantId !== wantedVariant) {
    await unloadTranscriber();
  }

  if (transcriberPromise) {
    return transcriberPromise;
  }

  transcriberPromise = (async () => {
    fileProgressMap.clear();
    const [{ pipeline }, gpu] = await Promise.all([
      loadTransformers(),
      wantedDevice === 'webgpu' ? detectWebGpuCapabilities() : Promise.resolve({ supported: false, shaderF16: false }),
    ]);

    const progressCallback = (progress) => {
      const aggregated = aggregateProgress(progress);
      if (typeof onProgress === 'function') {
        onProgress(aggregated);
      }
    };

    /** @type {Array<{ id: string, device: 'webgpu'|'wasm', dtype: string | Record<string, string> }>} */
    const candidates = [];
    if (wantedDevice === 'webgpu' && gpu.supported) {
      if (wantedVariant === 'webgpu-fp32') {
        candidates.push({ id: 'webgpu-fp32', device: 'webgpu', dtype: 'fp32' });
      } else {
        candidates.push({
          id: 'webgpu-fp32-q4',
          device: 'webgpu',
          dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' },
        });
        candidates.push({ id: 'webgpu-fp32', device: 'webgpu', dtype: 'fp32' });
      }
    }
    candidates.push({ id: 'wasm-q8', device: 'wasm', dtype: 'q8' });

    let instance = null;
    let chosen = candidates[candidates.length - 1];
    let lastError = null;

    for (const candidate of candidates) {
      try {
        instance = await pipeline(
          'automatic-speech-recognition',
          MODEL_ID,
          {
            dtype: candidate.dtype,
            device: candidate.device,
            progress_callback: progressCallback,
          },
        );
        chosen = candidate;
        break;
      } catch (err) {
        lastError = err;
        console.warn(`[Kryss Tale] Kunne ikkje lasta ${candidate.device} (${formatDtypeLabel(candidate.dtype)}):`, err?.message || err);
      }
    }

    if (!instance) {
      throw lastError || new Error('Kunne ikkje initialisera talemodell');
    }

    transcriberInstance = instance;
    activeDevice = chosen.device;
    activeDtype = formatDtypeLabel(chosen.dtype);
    activeVariantId = chosen.id;

    let totalBytes = 0;
    for (const entry of fileProgressMap.values()) {
      totalBytes += entry.total || entry.loaded;
    }

    return {
      transcriber: instance,
      device: activeDevice,
      dtype: activeDtype,
      variantId: activeVariantId,
      numThreads: activeNumThreads,
      totalBytes,
    };
  })().catch((err) => {
    transcriberPromise = null;
    transcriberInstance = null;
    activeDevice = null;
    activeDtype = null;
    activeVariantId = null;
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

  const preferredDevice = options.preferredDevice === 'webgpu' ? 'webgpu' : 'wasm';
  const preferredVariantId = typeof options.preferredVariantId === 'string' ? options.preferredVariantId : '';
  let { transcriber, device, dtype, numThreads } = await ensureTranscriber(onProgress, preferredDevice, preferredVariantId);
  const { primary, fallback } = buildWhisperOptions(transcriber, options);

  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  let text = '';
  try {
    const output = await transcriber(audio, primary);
    text = extractTranscriptText(output);
  } catch (err) {
    // Hvis prompt_ids/initial_prompt ikke støttes av en spesifikk runtime-versjon, prøv uten prompt
    if (primary !== fallback) {
      try {
        const retryOutput = await transcriber(audio, fallback);
        text = extractTranscriptText(retryOutput);
      } catch (retryErr) {
        if (device !== 'webgpu') throw retryErr;
        text = '';
      }
    } else if (device !== 'webgpu') {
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

  // Dersom eksperimentell WebGPU gav tom eller degenerert utdata, fall automatisk tilbake til WASM q8
  if (device === 'webgpu' && isDegenerateTranscript(text)) {
    console.warn('[Kryss Tale] WebGPU gav tom/ugyldig utdata — fell automatisk tilbake til WASM q8.');
    const wasmInfo = await ensureTranscriber(onProgress, 'wasm');
    transcriber = wasmInfo.transcriber;
    device = wasmInfo.device;
    dtype = wasmInfo.dtype;
    numThreads = wasmInfo.numThreads;
    const wasmOpts = buildWhisperOptions(transcriber, options);
    try {
      const out = await transcriber(audio, wasmOpts.primary);
      text = extractTranscriptText(out);
      if (isDegenerateTranscript(text) && wasmOpts.primary !== wasmOpts.fallback) {
        const retryOut = await transcriber(audio, wasmOpts.fallback);
        text = extractTranscriptText(retryOut);
      }
    } catch {
      const retryOut = await transcriber(audio, wasmOpts.fallback);
      text = extractTranscriptText(retryOut);
    }
  }

  if (isDegenerateTranscript(text)) {
    text = '';
  }

  warmedUp = true;
  const endedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();

  return {
    text,
    device,
    dtype,
    numThreads,
    durationMs: Math.max(0, Math.round(endedAt - startedAt)),
  };
}

/**
 * Førehandsvarmar modellen med eit lett 0,4 s stille klipp etter innlasting,
 * slik at shader-kompilering (WebGPU) eller WASM-JIT er ferdig før første opptak.
 */
async function runWarmup(onProgress, preferredDevice = 'wasm', preferredVariantId = '') {
  const info = await ensureTranscriber(onProgress, preferredDevice, preferredVariantId);
  if (warmedUp) {
    return { ...info, warmupMs: 0 };
  }
  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  try {
    const silence = new Float32Array(6400); // 0,4 s @ 16 kHz
    await info.transcriber(silence, {
      ...WHISPER_DECODE_OPTIONS,
      max_new_tokens: 1,
      language: 'no',
      task: 'transcribe',
    });
    warmedUp = true;
  } catch (err) {
    console.warn('[Kryss Tale] Warmup feila (ikkje kritisk):', err?.message || err);
  }
  const endedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    ...info,
    warmupMs: Math.max(0, Math.round(endedAt - startedAt)),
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
  activeDtype = null;
  activeVariantId = null;
  warmedUp = false;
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
          warmedUp,
          device: activeDevice,
          dtype: activeDtype,
          variantId: activeVariantId,
          numThreads: activeNumThreads,
          modelId: MODEL_ID,
        });
        return;
      }

      if (type === 'preload') {
        const preferredDevice = msg.preferredDevice === 'webgpu' ? 'webgpu' : 'wasm';
        const preferredVariantId = typeof msg.modelVariant === 'string' ? msg.modelVariant : '';
        const info = msg.warmup
          ? await runWarmup(postProgress, preferredDevice, preferredVariantId)
          : await ensureTranscriber(postProgress, preferredDevice, preferredVariantId);
        self.postMessage({
          id,
          type: 'ready',
          device: info.device,
          dtype: info.dtype,
          variantId: info.variantId,
          numThreads: info.numThreads,
          totalBytes: info.totalBytes,
          warmupMs: info.warmupMs || 0,
          modelId: MODEL_ID,
        });
        return;
      }

      if (type === 'warmup') {
        const preferredDevice = msg.preferredDevice === 'webgpu' ? 'webgpu' : 'wasm';
        const preferredVariantId = typeof msg.modelVariant === 'string' ? msg.modelVariant : '';
        const { device, dtype, variantId, numThreads, totalBytes, warmupMs } = await runWarmup(postProgress, preferredDevice, preferredVariantId);
        self.postMessage({
          id,
          type: 'warmed',
          device,
          dtype,
          variantId,
          numThreads,
          totalBytes,
          warmupMs,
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
