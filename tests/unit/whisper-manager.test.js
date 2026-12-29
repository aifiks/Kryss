import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  WHISPER_MODEL_ID,
  WHISPER_STORAGE_KEY,
  WHISPER_ACTIVE_VARIANT_KEY,
  WHISPER_APPROX_SIZE_MB,
  WHISPER_MODEL_VARIANTS,
  TRANSFORMERS_CACHE_NAME,
  WHISPER_RUNTIME_CACHE_NAME,
  CURATED_BIRD_SEED_NAMES,
  buildSpeciesInitialPrompt,
  buildLocalityInitialPrompt,
  formatBytesToMB,
  isWhisperModelReady,
  getWhisperModelStatus,
  getWhisperModelsStatus,
  getActiveWhisperVariantId,
  selectWhisperModelVariant,
  downloadWhisperModel,
  downloadWhisperModelVariant,
  deleteWhisperModel,
  deleteWhisperModelVariant,
  transcribeAudioWithWhisper,
  terminateWhisperWorker,
  warmUpWhisperWorker,
  readWhisperWorkerDiagnostics,
  _setWhisperWorkerFactoryForTests,
} from '../../public/js/whisper-manager.js';
import {
  WHISPER_DECODE_OPTIONS,
  buildWhisperOptions,
  isDegenerateTranscript,
  resolveWasmThreadConfig,
} from '../../public/js/whisper-worker.js';

describe('whisper-manager kontekstprompter og formatering', () => {
  it('bygger Modus A-prompt med ~50 representative norske fuglenavn', () => {
    expect(CURATED_BIRD_SEED_NAMES.length).toBeGreaterThanOrEqual(45);
    expect(CURATED_BIRD_SEED_NAMES.length).toBeLessThanOrEqual(55);
    const prompt = buildSpeciesInitialPrompt();
    expect(prompt).toContain('Norske fuglenamn:');
    expect(prompt).toContain('gråsisik');
    expect(prompt).toContain('lauvsongar');
    expect(prompt).toContain('kjøttmeis');
  });

  it('bygger Modus B-prompt med inntil 50 unike lokalitetsnavn', () => {
    const many = Array.from({ length: 80 }, (_, i) => ({ name: `Lokalitet ${i}` }));
    many.unshift({ name: 'Hiskjo' }, { name: 'Hiskjo' }, { name: 'Melkevika' }, { name: 'Sævarhagsvika' });
    const prompt = buildLocalityInitialPrompt(many);
    expect(prompt).toContain('Norske stadnamn og fuglelokalitetar:');
    expect(prompt).toContain('Hiskjo, Melkevika, Sævarhagsvika');
    const namesPart = prompt.split(': ')[1].split(', ');
    expect(namesPart.length).toBe(50);
  });

  it('filtrerer og prioriterer dynamisk fonetisk krevende arter i sesong i buildSpeciesInitialPrompt', () => {
    const janPrompt = buildSpeciesInitialPrompt([], 50, { month: 1, localSpeciesNames: ['vannrikse'] });
    expect(janPrompt).toContain('vannrikse');
    expect(janPrompt).toContain('sidensvans');
    expect(janPrompt).toContain('alkekonge');
    expect(janPrompt).toContain('polarmåke');
    expect(janPrompt).toContain('kjøttmeis');
    expect(janPrompt).not.toContain('lauvsongar');
    expect(janPrompt).not.toContain('låvesvale');
    expect(janPrompt).not.toContain('tårnseiler');
    expect(janPrompt).not.toContain('makrellterne');

    const junPrompt = buildSpeciesInitialPrompt({ month: 6 });
    expect(junPrompt).toContain('lauvsongar');
    expect(junPrompt).toContain('låvesvale');
    expect(junPrompt).toContain('tårnseiler');
    expect(junPrompt).toContain('makrellterne');
    expect(junPrompt).toContain('svarthvit fluesnapper');
    expect(junPrompt).not.toContain('alkekonge');
    expect(junPrompt).not.toContain('polarmåke');
    expect(junPrompt).not.toContain('konglebit');
    expect(junPrompt).not.toContain('praktærfugl');
  });

  it('bruker aldri fuglenavn i NB-Whisper-prompt når artsgruppe ikke er fugl (f.eks. pattedyr eller fremtidige grupper)', () => {
    const mammalPrompt = buildSpeciesInitialPrompt({
      speciesGroup: '11',
      groupName: 'Pattedyr',
      month: 6,
      extraNames: ['elg', 'rådyr', 'rødrev'],
      localSpeciesNames: ['grevling'],
    });
    expect(mammalPrompt).toContain('Norske pattedyrnamn:');
    expect(mammalPrompt).toContain('grevling, elg, rådyr, rødrev');
    expect(mammalPrompt).not.toContain('fuglenamn');
    expect(mammalPrompt).not.toContain('kjøttmeis');
    expect(mammalPrompt).not.toContain('lauvsongar');

    const butterflyPrompt = buildSpeciesInitialPrompt({
      speciesGroup: '14',
      groupName: 'Sommerfuglar',
      extraNames: ['neslesommerfugl', 'sitronsommerfugl'],
    });
    expect(butterflyPrompt).toContain('Norske artsnamn (sommerfuglar): neslesommerfugl, sitronsommerfugl.');
    expect(butterflyPrompt).not.toContain('fuglenamn');
    expect(butterflyPrompt).not.toContain('kjøttmeis');

    const emptyFuturePrompt = buildSpeciesInitialPrompt({
      speciesGroup: '4',
      groupName: 'Amfibier og krypdyr',
    });
    expect(emptyFuturePrompt).toBe('Norske artsnamn (amfibier og krypdyr).');
    expect(emptyFuturePrompt).not.toContain('kjøttmeis');
  });

  it('byggjer fleirgruppe-prompt frå valde artsgrupper utan å leka fuglenamn når fugl ikkje er huka av', () => {
    const multiWithBirds = buildSpeciesInitialPrompt({
      speciesGroups: ['11', '1', '8'],
      groupNames: ['Pattedyr', 'Karplantar', 'Fuglar'],
      month: 6,
      extraNames: ['elg', 'blåbær', 'rødrev', 'bjørk'],
      localSpeciesNames: ['grevling'],
    });
    expect(multiWithBirds).toContain('Norske artsnamn (pattedyr, karplantar, fuglar):');
    expect(multiWithBirds).toContain('grevling');
    expect(multiWithBirds).toContain('elg');
    expect(multiWithBirds).toContain('blåbær');
    expect(multiWithBirds).toContain('lauvsongar');

    const multiWithoutBirds = buildSpeciesInitialPrompt({
      speciesGroups: ['11', '1'],
      groupNames: ['Pattedyr', 'Karplantar'],
      month: 6,
      extraNames: ['elg', 'blåbær', 'rødrev', 'bjørk'],
    });
    expect(multiWithoutBirds).toContain('Norske artsnamn (pattedyr, karplantar):');
    expect(multiWithoutBirds).toContain('elg, blåbær, rødrev, bjørk');
    expect(multiWithoutBirds).not.toContain('fuglenamn');
    expect(multiWithoutBirds).not.toContain('kjøttmeis');
    expect(multiWithoutBirds).not.toContain('lauvsongar');

    const locNoBirds = buildLocalityInitialPrompt([{ name: 'Hiskjo' }], 50, { speciesGroups: ['11', '1'] });
    expect(locNoBirds).toBe('Norske stadnamn og lokalitetar: Hiskjo.');

    const locWithBirds = buildLocalityInitialPrompt([{ name: 'Hiskjo' }], 50, { speciesGroups: ['11', '8'] });
    expect(locWithBirds).toBe('Norske stadnamn og fuglelokalitetar: Hiskjo.');
  });

  it('formaterer byte til MB lesbart', () => {
    expect(formatBytesToMB(80 * 1024 * 1024)).toBe('80,0 MB');
    expect(formatBytesToMB(0)).toBe('0,0 MB');
  });

  it('beskytter NB-Whisper mot treg 448-token-løkke, WebGPU q8-feil og utropstegn-utdata', () => {
    expect(WHISPER_DECODE_OPTIONS.max_new_tokens).toBeLessThanOrEqual(32);
    expect(WHISPER_DECODE_OPTIONS.num_beams).toBe(1);
    expect(WHISPER_DECODE_OPTIONS.repetition_penalty).toBeUndefined();
    expect(WHISPER_DECODE_OPTIONS.no_repeat_ngram_size).toBeGreaterThanOrEqual(2);
    expect(WHISPER_DECODE_OPTIONS.condition_on_previous_text).toBe(false);

    // Degenerert utdata (token 0 = '!') og støy skal fanges opp
    expect(isDegenerateTranscript('!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!')).toBe(true);
    expect(isDegenerateTranscript('.......')).toBe(true);
    expect(isDegenerateTranscript('')).toBe(true);
    expect(isDegenerateTranscript('! ! ! a ! ! ! !')).toBe(true);
    expect(isDegenerateTranscript('[BLANK_AUDIO]')).toBe(true);
    expect(isDegenerateTranscript('(stillhet)')).toBe(true);

    // Gyldige norske fugle- og stedsnavn skal slippe gjennom
    expect(isDegenerateTranscript('lauvsongar')).toBe(false);
    expect(isDegenerateTranscript('nordfirfisle')).toBe(false);
    expect(isDegenerateTranscript('gråsisik, ssp. cabaret')).toBe(false);
    expect(isDegenerateTranscript('Hiskjo')).toBe(false);
    expect(isDegenerateTranscript('Å')).toBe(false);

    // Prompt-ID-er skal alltid begrenses godt under 224 tokens
    const fakeTranscriber = {
      tokenizer: {
        get_prompt_ids: () => new Array(250).fill(42),
      },
    };
    const { primary, fallback } = buildWhisperOptions(fakeTranscriber, {
      language: 'no',
      task: 'transcribe',
      initial_prompt: 'Norske fuglenamn: blåmeis.',
    });
    expect(primary.prompt_ids.length).toBeLessThanOrEqual(200);
    expect(primary.max_new_tokens).toBe(WHISPER_DECODE_OPTIONS.max_new_tokens);
    expect(fallback.prompt_ids).toBeUndefined();

    // WebGPU (fp32/q4) er tilrådd standard med automatisk fallback til WASM q8 (aldri fp16, webgpu q8 eller rein fp32)
    const workerSrc = readFileSync(resolve(process.cwd(), 'public/js/whisper-worker.js'), 'utf8');
    expect(workerSrc).toContain("device: 'wasm', dtype: 'q8'");
    expect(workerSrc).toContain("encoder_model: 'fp32', decoder_model_merged: 'q4'");
    expect(workerSrc).not.toContain("dtype: 'fp16'");
    expect(workerSrc).not.toContain("device: 'webgpu', dtype: 'q8'");
    expect(workerSrc).not.toContain("device: 'webgpu', dtype: 'fp32'");
    expect(workerSrc).toContain('onnx.wasm.proxy = false');
    expect(workerSrc).toContain('enqueueWorkerTask');
    expect(workerSrc).toContain('disposeIfPossible');

    // Berre to variantar i innstillingane: webgpu-fp32-q4 (tilrådd, ~200 MB) og wasm-q8 (alternativ)
    expect(WHISPER_APPROX_SIZE_MB).toBe(200);
    expect(WHISPER_MODEL_VARIANTS.map((v) => v.id)).toEqual(['webgpu-fp32-q4', 'wasm-q8']);
    expect(WHISPER_MODEL_VARIANTS[0].recommended).toBe(true);
    expect(WHISPER_MODEL_VARIANTS[0].approxSizeMB).toBe(200);
    expect(WHISPER_MODEL_VARIANTS[1].descriptionKey).toBe('settings.whisper.wasm_alt_desc');
  });

  it('set numThreads til 1 når crossOriginIsolated eller SharedArrayBuffer manglar (iPadOS Safari-sikring)', () => {
    expect(resolveWasmThreadConfig({ crossOriginIsolated: false, SharedArrayBuffer: function SAB() {} }).numThreads).toBe(1);
    expect(resolveWasmThreadConfig({ crossOriginIsolated: true, SharedArrayBuffer: undefined }).numThreads).toBe(1);
    expect(resolveWasmThreadConfig({ crossOriginIsolated: false, SharedArrayBuffer: undefined }).numThreads).toBe(1);

    const isolatedCfg = resolveWasmThreadConfig({ crossOriginIsolated: true, SharedArrayBuffer: function SAB() {} });
    expect(isolatedCfg.canMultiThread).toBe(true);
    expect(isolatedCfg.numThreads).toBeGreaterThanOrEqual(1);
    expect(isolatedCfg.numThreads).toBeLessThanOrEqual(4);
  });
});

describe('whisper-manager nedlasting, status, transkripsjon og sletting', () => {
  let store;
  let cacheStore;
  let lastPostedMessages;

  class MockWorker {
    constructor() {
      this.listeners = new Set();
    }
    addEventListener(type, fn) {
      if (type === 'message') this.listeners.add(fn);
    }
    removeEventListener(type, fn) {
      if (type === 'message') this.listeners.delete(fn);
    }
    emit(data) {
      for (const fn of this.listeners) {
        fn({ data });
      }
    }
    postMessage(msg) {
      lastPostedMessages.push(msg);
      if (msg.type === 'preload') {
        const isWasm = msg.modelVariant === 'wasm-q8' || msg.preferredDevice === 'wasm';
        queueMicrotask(() => {
          this.emit({
            type: 'progress',
            id: msg.id,
            percent: 50,
            loadedBytes: 40 * 1024 * 1024,
            totalBytes: 80 * 1024 * 1024,
            file: isWasm ? 'encoder_model_quantized.onnx' : 'decoder_model_merged_q4.onnx',
          });
          if (isWasm) {
            cacheStore.get(TRANSFORMERS_CACHE_NAME).set(
              `https://huggingface.co/${WHISPER_MODEL_ID}/resolve/main/encoder_model_quantized.onnx`,
              new Response('onnx-data', { headers: { 'content-length': String(80 * 1024 * 1024) } })
            );
          } else {
            cacheStore.get(TRANSFORMERS_CACHE_NAME).set(
              `https://huggingface.co/${WHISPER_MODEL_ID}/resolve/main/decoder_model_merged_q4.onnx`,
              new Response('onnx-data', { headers: { 'content-length': String(80 * 1024 * 1024) } })
            );
          }
          this.emit({
            type: 'ready',
            id: msg.id,
            device: isWasm ? 'wasm' : 'webgpu',
            dtype: isWasm ? 'q8' : 'fp32/q4',
            variantId: isWasm ? 'wasm-q8' : 'webgpu-fp32-q4',
            modelId: WHISPER_MODEL_ID,
          });
        });
      } else if (msg.type === 'transcribe') {
        queueMicrotask(() => {
          this.emit({
            type: 'transcript',
            id: msg.id,
            text: msg.options?.mode === 'locality' ? 'Melkevika' : 'løvsanger',
          });
        });
      } else if (msg.type === 'unload') {
        queueMicrotask(() => {
          this.emit({ type: 'unloaded', id: msg.id });
        });
      }
    }
    terminate() { terminateCount += 1; }
  }

  let terminateCount = 0;

  beforeEach(() => {
    terminateWhisperWorker();
    terminateCount = 0;
    store = {};
    lastPostedMessages = [];
    cacheStore = new Map([
      [TRANSFORMERS_CACHE_NAME, new Map()],
      [WHISPER_RUNTIME_CACHE_NAME, new Map([['https://cdn.jsdelivr.net/npm/@huggingface/transformers@3', new Response('js')]])],
    ]);

    vi.stubGlobal('localStorage', {
      getItem: vi.fn((k) => store[k] ?? null),
      setItem: vi.fn((k, v) => { store[k] = String(v); }),
      removeItem: vi.fn((k) => { delete store[k]; }),
    });

    vi.stubGlobal('caches', {
      keys: vi.fn(async () => Array.from(cacheStore.keys())),
      has: vi.fn(async (name) => cacheStore.has(name)),
      open: vi.fn(async (name) => {
        if (!cacheStore.has(name)) cacheStore.set(name, new Map());
        const map = cacheStore.get(name);
        return {
          keys: async () => Array.from(map.keys()).map((url) => ({ url })),
          match: async (req) => map.get(typeof req === 'string' ? req : req.url) || null,
          delete: async (req) => map.delete(typeof req === 'string' ? req : req.url),
        };
      }),
      delete: vi.fn(async (name) => cacheStore.delete(name)),
    });

    _setWhisperWorkerFactoryForTests(() => new MockWorker());
  });

  afterEach(() => {
    terminateWhisperWorker();
    _setWhisperWorkerFactoryForTests(null);
    vi.unstubAllGlobals();
  });

  it('laster ned modellen med fremdriftsrapportering, lagrer klar-status og transkriberer i begge moduser', async () => {
    expect(isWhisperModelReady()).toBe(false);
    expect(getActiveWhisperVariantId()).toBe('webgpu-fp32-q4');
    const progressEvents = [];

    const dl = await downloadWhisperModel((p) => progressEvents.push(p));
    expect(dl.device).toBe('webgpu');
    expect(dl.variantId).toBe('webgpu-fp32-q4');
    expect(progressEvents.length).toBeGreaterThan(0);
    expect(progressEvents[0].percent).toBe(50);
    expect(isWhisperModelReady()).toBe(true);
    expect(store[WHISPER_STORAGE_KEY]).toBeTruthy();

    const status = await getWhisperModelStatus();
    expect(status.ready).toBe(true);
    expect(status.cachedBytes).toBe(80 * 1024 * 1024);

    // Modus A: arter
    const artRes = await transcribeAudioWithWhisper(new Float32Array(16000), { mode: 'species' });
    expect(artRes.text).toBe('løvsanger');
    const artMsg = lastPostedMessages.find((m) => m.type === 'transcribe' && m.options?.mode === 'species');
    expect(artMsg.options.language).toBe('no');
    expect(artMsg.options.task).toBe('transcribe');
    expect(artMsg.options.initial_prompt).toContain('Norske fuglenamn:');

    // Modus B: lokaliteter
    const locRes = await transcribeAudioWithWhisper(new Float32Array(16000), {
      mode: 'locality',
      localities: [{ name: 'Hiskjo' }, { name: 'Melkevika' }],
    });
    expect(locRes.text).toBe('Melkevika');
    const locMsg = lastPostedMessages.find((m) => m.type === 'transcribe' && m.options?.mode === 'locality');
    expect(locMsg.options.initial_prompt).toContain('Hiskjo, Melkevika');
  });

  it('sletter nedlastede modellfiler og nullstiller status ved deleteWhisperModel()', async () => {
    await downloadWhisperModel();
    expect(isWhisperModelReady()).toBe(true);

    const del = await deleteWhisperModel();
    expect(del.deletedFiles).toBe(1);
    expect(isWhisperModelReady()).toBe(false);
    expect(cacheStore.has(WHISPER_RUNTIME_CACHE_NAME)).toBe(false);

    const status = await getWhisperModelStatus();
    expect(status.ready).toBe(false);
  });

  it('forhåndslaster kun worker når modellen allerede er merket klar', async () => {
    await warmUpWhisperWorker();
    expect(lastPostedMessages.length).toBe(0);

    store[WHISPER_STORAGE_KEY] = JSON.stringify({
      ready: true,
      modelId: WHISPER_MODEL_ID,
      bytes: 80 * 1024 * 1024,
      device: 'wasm',
    });

    await warmUpWhisperWorker();
    await warmUpWhisperWorker();
    const preloads = lastPostedMessages.filter((m) => m.type === 'preload');
    expect(preloads.length).toBe(1);
  });

  it('migrerer fjerna webgpu-fp32 i localStorage trygt til webgpu-fp32-q4', () => {
    store[WHISPER_ACTIVE_VARIANT_KEY] = 'webgpu-fp32';
    expect(getActiveWhisperVariantId()).toBe('webgpu-fp32-q4');
  });

  it('terminerer workeren når ein byter modellvariant med selectWhisperModelVariant()', async () => {
    const tCache = cacheStore.get(TRANSFORMERS_CACHE_NAME);
    tCache.set(`https://huggingface.co/${WHISPER_MODEL_ID}/resolve/main/encoder_model_quantized.onnx`, new Response('q8'));
    tCache.set(`https://huggingface.co/${WHISPER_MODEL_ID}/resolve/main/decoder_model_merged_quantized.onnx`, new Response('q8'));
    tCache.set(`https://huggingface.co/${WHISPER_MODEL_ID}/resolve/main/encoder_model.onnx`, new Response('fp32'));
    tCache.set(`https://huggingface.co/${WHISPER_MODEL_ID}/resolve/main/decoder_model_merged_q4.onnx`, new Response('q4'));

    await downloadWhisperModelVariant('wasm-q8');
    const beforeTerms = terminateCount;

    await selectWhisperModelVariant('webgpu-fp32-q4');
    expect(terminateCount).toBe(beforeTerms + 1);
    expect(getActiveWhisperVariantId()).toBe('webgpu-fp32-q4');

    // Ny transkripsjon skal oppretta ein fersk worker og senda den nye varianten
    await transcribeAudioWithWhisper(new Float32Array(16000), { mode: 'species' });
    const trMsg = lastPostedMessages.filter((m) => m.type === 'transcribe').pop();
    expect(trMsg.options.preferredDevice).toBe('webgpu');
    expect(trMsg.options.preferredVariantId).toBe('webgpu-fp32-q4');
  });

  it('slettar éin modell utan å fjerna felles metadata-filer når andre modellar er nedlasta', async () => {
    const tCache = cacheStore.get(TRANSFORMERS_CACHE_NAME);
    const sharedConfig = `https://huggingface.co/${WHISPER_MODEL_ID}/resolve/main/config.json`;
    const sharedTokenizer = `https://huggingface.co/${WHISPER_MODEL_ID}/resolve/main/tokenizer.json`;
    const q8Enc = `https://huggingface.co/${WHISPER_MODEL_ID}/resolve/main/encoder_model_quantized.onnx`;
    const q8Dec = `https://huggingface.co/${WHISPER_MODEL_ID}/resolve/main/decoder_model_merged_quantized.onnx`;
    const gpuEnc = `https://huggingface.co/${WHISPER_MODEL_ID}/resolve/main/encoder_model.onnx`;
    const gpuQ4Dec = `https://huggingface.co/${WHISPER_MODEL_ID}/resolve/main/decoder_model_merged_q4.onnx`;

    tCache.set(sharedConfig, new Response('{}', { headers: { 'content-length': '1024' } }));
    tCache.set(sharedTokenizer, new Response('{}', { headers: { 'content-length': '2048' } }));
    tCache.set(q8Enc, new Response('q8e', { headers: { 'content-length': String(40 * 1024 * 1024) } }));
    tCache.set(q8Dec, new Response('q8d', { headers: { 'content-length': String(40 * 1024 * 1024) } }));
    tCache.set(gpuEnc, new Response('gpue', { headers: { 'content-length': String(90 * 1024 * 1024) } }));
    tCache.set(gpuQ4Dec, new Response('gpuq4d', { headers: { 'content-length': String(60 * 1024 * 1024) } }));

    await selectWhisperModelVariant('webgpu-fp32-q4');
    expect(getActiveWhisperVariantId()).toBe('webgpu-fp32-q4');

    // Slett aktiv GPU fp32/q4 -> både decoder_model_merged_q4.onnx og encoder_model.onnx skal slettast,
    // medan felles metadata og wasm-q8-filer framleis er att
    const res1 = await deleteWhisperModelVariant('webgpu-fp32-q4');
    expect(res1.deletedFiles).toBe(2);
    expect(tCache.has(gpuQ4Dec)).toBe(false);
    expect(tCache.has(gpuEnc)).toBe(false);
    expect(tCache.has(sharedConfig)).toBe(true);
    expect(tCache.has(sharedTokenizer)).toBe(true);
    expect(tCache.has(q8Enc)).toBe(true);
    // Skal automatisk falla tilbake til wasm-q8 fordi han framleis er nedlasta
    expect(res1.activeVariantId).toBe('wasm-q8');
    expect(getActiveWhisperVariantId()).toBe('wasm-q8');
    expect(isWhisperModelReady()).toBe(true);

    // Slett siste modell (wasm-q8) -> no skal også felles metadata-filer slettast og Whisper deaktiverast
    const res2 = await deleteWhisperModelVariant('wasm-q8');
    expect(res2.remainingVariantIds).toEqual([]);
    expect(res2.activeVariantId).toBeNull();
    expect(tCache.has(sharedConfig)).toBe(false);
    expect(tCache.has(sharedTokenizer)).toBe(false);
    expect(isWhisperModelReady()).toBe(false);

    const overview = await getWhisperModelsStatus();
    expect(overview.models.every((m) => !m.downloaded && !m.active)).toBe(true);
  });

  it('gjenbrukar same Web Worker-instans mellom søk og loggar workerStatus + køyretid per søk', async () => {
    let workerCreatedCount = 0;
    const lifecycleTrace = [];

    class LifecycleMockWorker {
      constructor() {
        workerCreatedCount += 1;
        this.listeners = new Set();
      }
      addEventListener(type, fn) {
        if (type === 'message') this.listeners.add(fn);
      }
      emit(data) {
        for (const fn of this.listeners) fn({ data });
      }
      postMessage(msg) {
        lastPostedMessages.push(msg);
        if (msg.type === 'transcribe') {
          const isSecond = lastPostedMessages.filter((m) => m.type === 'transcribe').length >= 2;
          queueMicrotask(() => {
            if (!isSecond) {
              this.emit({ id: msg.id, type: 'lifecycle', workerStatus: 'loading' });
              lifecycleTrace.push(readWhisperWorkerDiagnostics().workerStatus);
            }
            this.emit({ id: msg.id, type: 'lifecycle', workerStatus: 'transcribing' });
            lifecycleTrace.push(readWhisperWorkerDiagnostics().workerStatus);

            if (msg.options?.initial_prompt?.includes('FEIL_TEST')) {
              this.emit({ id: msg.id, type: 'error', error: 'Simulert WASM-feil' });
              return;
            }
            this.emit({
              id: msg.id,
              type: 'result',
              text: isSecond ? 'blåmeis' : 'kjøttmeis',
              device: 'wasm',
              dtype: 'q8',
              numThreads: 1,
              crossOriginIsolated: false,
              hasSharedArrayBuffer: false,
              sessionReused: isSecond,
              sessionLoadCount: 1,
              durationMs: isSecond ? 140 : 480,
            });
          });
        }
      }
      terminate() { terminateCount += 1; }
    }

    _setWhisperWorkerFactoryForTests(() => new LifecycleMockWorker());

    const res1 = await transcribeAudioWithWhisper(new Float32Array(16000), { mode: 'species' });
    expect(res1.text).toBe('kjøttmeis');
    expect(res1.workerId).toBe(1);
    expect(res1.workerReused).toBe(false);
    expect(res1.sessionReused).toBe(false);

    const res2 = await transcribeAudioWithWhisper(new Float32Array(16000), { mode: 'species' });
    expect(res2.text).toBe('blåmeis');
    expect(res2.workerId).toBe(1);
    expect(res2.workerReused).toBe(true);
    expect(res2.sessionReused).toBe(true);
    expect(workerCreatedCount).toBe(1);
    expect(lifecycleTrace).toEqual(['loading', 'transcribing', 'transcribing']);

    const diagAfter2 = readWhisperWorkerDiagnostics();
    expect(diagAfter2.workerStatus).toBe('idle');
    expect(diagAfter2.workerId).toBe(1);
    expect(diagAfter2.attemptCount).toBe(2);
    expect(diagAfter2.sessionLoaded).toBe(true);
    expect(diagAfter2.history.length).toBe(2);
    expect(diagAfter2.history[0].attempt).toBe(2);
    expect(diagAfter2.history[0].sessionReused).toBe(true);
    expect(typeof diagAfter2.history[0].durationMs).toBe('number');
    expect(diagAfter2.history[1].attempt).toBe(1);

    await expect(
      transcribeAudioWithWhisper(new Float32Array(16000), { initialPrompt: 'FEIL_TEST' })
    ).rejects.toThrow('Simulert WASM-feil');

    const diagAfterErr = readWhisperWorkerDiagnostics();
    expect(diagAfterErr.workerStatus).toBe('error');
    expect(diagAfterErr.lastError).toBe('Simulert WASM-feil');
    expect(diagAfterErr.history[0].status).toBe('error');
    expect(workerCreatedCount).toBe(1);
  });
});
