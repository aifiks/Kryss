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
/** @type {string|null} */
let loadingVariantId = null;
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
let activeCrossOriginIsolated = false;
/** @type {boolean} */
let activeHasSharedArrayBuffer = false;
/** @type {number} */
let sessionLoadCount = 0;
/** @type {number} */
let cachedTotalBytes = 0;
/** @type {boolean} */
let warmedUp = false;
/** @type {Promise<void>} */
let workerTaskQueue = Promise.resolve();

/**
 * Sporer nedlastede og totale byte på tvers av alle modellfiler for en jevn,
 * samlet fremdriftslinje (prosent + MB).
 * @type {Map<string, { loaded: number, total: number, done: boolean }>}
 */
const fileProgressMap = new Map();

/**
 * Avgjer trygg tråd-konfigurasjon for ONNX Runtime WASM.
 * Krev både `crossOriginIsolated === true` og `SharedArrayBuffer` for å bruka fleire trådar;
 * elles fell me alltid tilbake til `numThreads = 1` så iPadOS Safari / WebKit ikkje heng seg.
 *
 * @param {any} [envLike=globalThis]
 * @returns {{ crossOriginIsolated: boolean, hasSharedArrayBuffer: boolean, canMultiThread: boolean, numThreads: number }}
 */
export function resolveWasmThreadConfig(envLike = globalThis) {
  const isCrossOriginIsolated = Boolean(envLike && envLike.crossOriginIsolated === true);
  const hasSharedArrayBuffer = Boolean(envLike && typeof envLike.SharedArrayBuffer !== 'undefined');
  const canMultiThread = isCrossOriginIsolated && hasSharedArrayBuffer;
  const hw = typeof navigator !== 'undefined' ? (Number(navigator.hardwareConcurrency) || 1) : 1;
  const numThreads = canMultiThread ? Math.max(1, Math.min(4, hw)) : 1;
  return {
    crossOriginIsolated: isCrossOriginIsolated,
    hasSharedArrayBuffer,
    canMultiThread,
    numThreads,
  };
}

/**
 * Frigjer mellombelse tensorar/verdiar dersom objektet har ein `.dispose()`-metode.
 * @param {any} value
 */
function disposeIfPossible(value) {
  if (!value || typeof value !== 'object') return;
  if (typeof value.dispose === 'function') {
    try {
      value.dispose();
    } catch {
      // Ignorer oppryddingsfeil
    }
  }
}

/**
 * Køyrer worker-oppgåver éi om gongen slik at ONNX-sesjonen aldri får overlappande
 * `warmup`- og `transcribe`-kall samstundes.
 *
 * @template T
 * @param {() => Promise<T>} fn
 * @returns {Promise<T>}
 */
function enqueueWorkerTask(fn) {
  const next = workerTaskQueue.then(fn, fn);
  workerTaskQueue = next.then(() => undefined, () => undefined);
  return next;
}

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
    const threadCfg = resolveWasmThreadConfig(globalThis);
    activeNumThreads = threadCfg.numThreads;
    activeCrossOriginIsolated = threadCfg.crossOriginIsolated;
    activeHasSharedArrayBuffer = threadCfg.hasSharedArrayBuffer;
    if (mod.env.backends?.onnx?.wasm) {
      mod.env.backends.onnx.wasm.numThreads = threadCfg.numThreads;
      // Me køyrer allereie i ein dedikert Web Worker — ikkje start nestla proxy-worker
      mod.env.backends.onnx.wasm.proxy = false;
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
 * Tilrådd standard er GPU (WebGPU med fp32 på encoder og q4 på decoder — aldri fp16,
 * som gir numerisk overflow på Adreno/Apple GPU), med automatisk fallback til CPU (WASM q8).
 * Brukaren kan også velja CPU (WASM q8) direkte dersom nettlesaren opplever problem med WebGPU.
 *
 * @param {(info: { status: string, file: string, percent: number, loadedBytes: number, totalBytes: number }) => void} [onProgress]
 * @param {'wasm'|'webgpu'} [preferredDevice='webgpu']
 * @returns {Promise<{ transcriber: any, device: 'webgpu'|'wasm', dtype: string, numThreads: number, totalBytes: number }>}
 */
async function ensureTranscriber(onProgress, preferredDevice = 'webgpu', preferredVariantId = '', onLifecycle = null) {
  const normalizedVariant = preferredVariantId === 'webgpu-fp32' ? 'webgpu-fp32-q4' : preferredVariantId;
  const wantedVariant = normalizedVariant || (preferredDevice === 'wasm' ? 'wasm-q8' : 'webgpu-fp32-q4');
  const wantedDevice = wantedVariant.startsWith('webgpu') ? 'webgpu' : 'wasm';

  if (transcriberInstance && activeVariantId === wantedVariant) {
    return {
      transcriber: transcriberInstance,
      device: activeDevice || 'wasm',
      dtype: activeDtype || 'q8',
      variantId: activeVariantId,
      numThreads: activeNumThreads,
      crossOriginIsolated: activeCrossOriginIsolated,
      hasSharedArrayBuffer: activeHasSharedArrayBuffer,
      sessionReused: true,
      sessionLoadCount,
      totalBytes: cachedTotalBytes,
    };
  }

  if (transcriberPromise) {
    if (loadingVariantId === wantedVariant) {
      return transcriberPromise;
    }
    try {
      await transcriberPromise;
    } catch {
      // Ignorer feil frå tidlegare lasting før me prøver ny variant
    }
    if (transcriberInstance && activeVariantId === wantedVariant) {
      return {
        transcriber: transcriberInstance,
        device: activeDevice || 'wasm',
        dtype: activeDtype || 'q8',
        variantId: activeVariantId,
        numThreads: activeNumThreads,
        crossOriginIsolated: activeCrossOriginIsolated,
        hasSharedArrayBuffer: activeHasSharedArrayBuffer,
        sessionReused: true,
        sessionLoadCount,
        totalBytes: cachedTotalBytes,
      };
    }
  }

  if (transcriberInstance && activeVariantId !== wantedVariant) {
    await unloadTranscriber();
  }

  if (typeof onLifecycle === 'function') {
    onLifecycle('loading');
  }

  loadingVariantId = wantedVariant;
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
      candidates.push({
        id: 'webgpu-fp32-q4',
        device: 'webgpu',
        dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' },
      });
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
    sessionLoadCount += 1;

    let totalBytes = 0;
    for (const entry of fileProgressMap.values()) {
      totalBytes += entry.total || entry.loaded;
    }
    cachedTotalBytes = totalBytes;
    fileProgressMap.clear();

    return {
      transcriber: instance,
      device: activeDevice,
      dtype: activeDtype,
      variantId: activeVariantId,
      numThreads: activeNumThreads,
      crossOriginIsolated: activeCrossOriginIsolated,
      hasSharedArrayBuffer: activeHasSharedArrayBuffer,
      sessionReused: false,
      sessionLoadCount,
      totalBytes,
    };
  })().catch((err) => {
    transcriberInstance = null;
    activeDevice = null;
    activeDtype = null;
    activeVariantId = null;
    cachedTotalBytes = 0;
    fileProgressMap.clear();
    throw err;
  }).finally(() => {
    transcriberPromise = null;
    loadingVariantId = null;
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
async function runTranscription(audio, options = {}, onProgress, onLifecycle = null) {
  if (!(audio instanceof Float32Array) || audio.length === 0) {
    throw new Error('Ugyldig lydbuffer for transkripsjon');
  }

  const preferredDevice = options.preferredDevice === 'wasm' ? 'wasm' : 'webgpu';
  const preferredVariantId = typeof options.preferredVariantId === 'string' ? options.preferredVariantId : '';
  let info = await ensureTranscriber(onProgress, preferredDevice, preferredVariantId, onLifecycle);
  let { transcriber, device, dtype, numThreads } = info;
  const sessionReused = Boolean(info.sessionReused);
  const { primary, fallback } = buildWhisperOptions(transcriber, options);

  if (typeof onLifecycle === 'function') {
    onLifecycle('transcribing');
  }

  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  let text = '';
  let audioRef = audio;
  try {
    let output = null;
    try {
      output = await transcriber(audioRef, primary);
      text = extractTranscriptText(output);
    } catch (err) {
      // Hvis prompt_ids/initial_prompt ikke støttes av en spesifikk runtime-versjon, prøv uten prompt
      if (primary !== fallback) {
        let retryOutput = null;
        try {
          retryOutput = await transcriber(audioRef, fallback);
          text = extractTranscriptText(retryOutput);
        } catch (retryErr) {
          if (device !== 'webgpu') throw retryErr;
          text = '';
        } finally {
          disposeIfPossible(retryOutput);
          retryOutput = null;
        }
      } else if (device !== 'webgpu') {
        throw err;
      }
    } finally {
      disposeIfPossible(output);
      output = null;
    }

    // Hvis kontekst-prompt ga tom eller degenerert utdata (f.eks. «!!!!!»), prøv én gang uten prompt
    if (isDegenerateTranscript(text) && primary !== fallback) {
      let retryOutput = null;
      try {
        retryOutput = await transcriber(audioRef, fallback);
        text = extractTranscriptText(retryOutput);
      } catch {
        // Behold opprinnelig utdata og filtrer under
      } finally {
        disposeIfPossible(retryOutput);
        retryOutput = null;
      }
    }

    // Dersom eksperimentell WebGPU gav tom eller degenerert utdata, fall automatisk tilbake til WASM q8.
    // Når hovudtråden ber om delegert fallback (delegateWasmFallback), returnerer me eit flagg
    // slik at WebGPU-workeren kan terminérast og frigjera GPU-bufferar før WASM q8 lastast i ein fersk worker.
    if (device === 'webgpu' && isDegenerateTranscript(text)) {
      if (options?.delegateWasmFallback) {
        console.warn('[Kryss Tale] WebGPU gav tom/ugyldig utdata — bed hovudtråden om å starta fersk WASM q8-worker.');
        warmedUp = true;
        const endedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
        return {
          text: '',
          device,
          dtype,
          numThreads,
          crossOriginIsolated: activeCrossOriginIsolated,
          hasSharedArrayBuffer: activeHasSharedArrayBuffer,
          sessionReused,
          sessionLoadCount,
          fallbackToWasm: true,
          durationMs: Math.max(0, Math.round(endedAt - startedAt)),
        };
      }
      console.warn('[Kryss Tale] WebGPU gav tom/ugyldig utdata — fell automatisk tilbake til WASM q8.');
      const wasmInfo = await ensureTranscriber(onProgress, 'wasm', '', onLifecycle);
      transcriber = wasmInfo.transcriber;
      device = wasmInfo.device;
      dtype = wasmInfo.dtype;
      numThreads = wasmInfo.numThreads;
      const wasmOpts = buildWhisperOptions(transcriber, options);
      let out = null;
      let retryOut = null;
      try {
        out = await transcriber(audioRef, wasmOpts.primary);
        text = extractTranscriptText(out);
        if (isDegenerateTranscript(text) && wasmOpts.primary !== wasmOpts.fallback) {
          retryOut = await transcriber(audioRef, wasmOpts.fallback);
          text = extractTranscriptText(retryOut);
        }
      } catch {
        retryOut = await transcriber(audioRef, wasmOpts.fallback);
        text = extractTranscriptText(retryOut);
      } finally {
        disposeIfPossible(out);
        disposeIfPossible(retryOut);
        out = null;
        retryOut = null;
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
      crossOriginIsolated: activeCrossOriginIsolated,
      hasSharedArrayBuffer: activeHasSharedArrayBuffer,
      sessionReused,
      sessionLoadCount,
      durationMs: Math.max(0, Math.round(endedAt - startedAt)),
    };
  } finally {
    // Slepp referansen til lydbufferen straks inferensen er ferdig så GC kan frigjera minnet
    audioRef = null;
  }
}

/**
 * Førehandsvarmar modellen med eit lett 0,4 s stille klipp etter innlasting,
 * slik at shader-kompilering (WebGPU) eller WASM-JIT er ferdig før første opptak.
 */
async function runWarmup(onProgress, preferredDevice = 'webgpu', preferredVariantId = '', onLifecycle = null) {
  const info = await ensureTranscriber(onProgress, preferredDevice, preferredVariantId, onLifecycle);
  if (warmedUp) {
    return { ...info, warmupMs: 0 };
  }
  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  let silence = new Float32Array(6400); // 0,4 s @ 16 kHz
  let warmupOut = null;
  try {
    warmupOut = await info.transcriber(silence, {
      ...WHISPER_DECODE_OPTIONS,
      max_new_tokens: 1,
      language: 'no',
      task: 'transcribe',
    });
    warmedUp = true;
  } catch (err) {
    console.warn('[Kryss Tale] Warmup feila (ikkje kritisk):', err?.message || err);
  } finally {
    disposeIfPossible(warmupOut);
    warmupOut = null;
    silence = null;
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
  loadingVariantId = null;
  activeDevice = null;
  activeDtype = null;
  activeVariantId = null;
  cachedTotalBytes = 0;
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

    const postLifecycle = (workerStatus) => {
      self.postMessage({ id, type: 'lifecycle', workerStatus });
    };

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
        crossOriginIsolated: activeCrossOriginIsolated,
        hasSharedArrayBuffer: activeHasSharedArrayBuffer,
        sessionLoadCount,
        modelId: MODEL_ID,
      });
      return;
    }

    let transferredAudio = null;
    if (type === 'transcribe') {
      transferredAudio = msg.audio instanceof Float32Array
        ? msg.audio
        : new Float32Array(msg.audio || []);
      msg.audio = null;
    }

    try {
      if (type === 'preload') {
        const preferredDevice = msg.preferredDevice === 'wasm' ? 'wasm' : 'webgpu';
        const preferredVariantId = typeof msg.modelVariant === 'string' ? msg.modelVariant : '';
        const info = await enqueueWorkerTask(() => (
          msg.warmup
            ? runWarmup(postProgress, preferredDevice, preferredVariantId, postLifecycle)
            : ensureTranscriber(postProgress, preferredDevice, preferredVariantId, postLifecycle)
        ));
        self.postMessage({
          id,
          type: 'ready',
          device: info.device,
          dtype: info.dtype,
          variantId: info.variantId,
          numThreads: info.numThreads,
          crossOriginIsolated: info.crossOriginIsolated,
          hasSharedArrayBuffer: info.hasSharedArrayBuffer,
          sessionReused: Boolean(info.sessionReused),
          sessionLoadCount: info.sessionLoadCount,
          totalBytes: info.totalBytes,
          warmupMs: info.warmupMs || 0,
          modelId: MODEL_ID,
        });
        return;
      }

      if (type === 'warmup') {
        const preferredDevice = msg.preferredDevice === 'wasm' ? 'wasm' : 'webgpu';
        const preferredVariantId = typeof msg.modelVariant === 'string' ? msg.modelVariant : '';
        const info = await enqueueWorkerTask(() => runWarmup(postProgress, preferredDevice, preferredVariantId, postLifecycle));
        self.postMessage({
          id,
          type: 'warmed',
          device: info.device,
          dtype: info.dtype,
          variantId: info.variantId,
          numThreads: info.numThreads,
          crossOriginIsolated: info.crossOriginIsolated,
          hasSharedArrayBuffer: info.hasSharedArrayBuffer,
          sessionReused: Boolean(info.sessionReused),
          sessionLoadCount: info.sessionLoadCount,
          totalBytes: info.totalBytes,
          warmupMs: info.warmupMs,
          modelId: MODEL_ID,
        });
        return;
      }

      if (type === 'transcribe') {
        const result = await enqueueWorkerTask(async () => {
          try {
            return await runTranscription(transferredAudio, msg.options || {}, postProgress, postLifecycle);
          } finally {
            transferredAudio = null;
          }
        });
        self.postMessage({
          id,
          type: 'result',
          ...result,
        });
        return;
      }

      if (type === 'unload') {
        await enqueueWorkerTask(() => unloadTranscriber());
        self.postMessage({ id, type: 'unloaded' });
        return;
      }

      self.postMessage({ id, type: 'error', error: `Ukjent worker-kommando: ${String(type)}` });
    } catch (err) {
      transferredAudio = null;
      self.postMessage({
        id,
        type: 'error',
        error: err?.message || String(err || 'Ukjent feil i talemodell-worker'),
      });
    }
  });
}
