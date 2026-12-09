import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  WHISPER_MODEL_ID,
  WHISPER_STORAGE_KEY,
  TRANSFORMERS_CACHE_NAME,
  WHISPER_RUNTIME_CACHE_NAME,
  CURATED_BIRD_SEED_NAMES,
  buildSpeciesInitialPrompt,
  buildLocalityInitialPrompt,
  formatBytesToMB,
  isWhisperModelReady,
  getWhisperModelStatus,
  downloadWhisperModel,
  deleteWhisperModel,
  transcribeAudioWithWhisper,
  terminateWhisperWorker,
  _setWhisperWorkerFactoryForTests,
} from '../../public/js/whisper-manager.js';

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

  it('formaterer byte til MB lesbart', () => {
    expect(formatBytesToMB(80 * 1024 * 1024)).toBe('80,0 MB');
    expect(formatBytesToMB(0)).toBe('0,0 MB');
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
        queueMicrotask(() => {
          this.emit({
            type: 'progress',
            id: msg.id,
            percent: 50,
            loadedBytes: 40 * 1024 * 1024,
            totalBytes: 80 * 1024 * 1024,
            file: 'encoder_model_quantized.onnx',
          });
          cacheStore.get(TRANSFORMERS_CACHE_NAME).set(
            `https://huggingface.co/${WHISPER_MODEL_ID}/resolve/main/encoder_model_quantized.onnx`,
            new Response('onnx-data', { headers: { 'content-length': String(80 * 1024 * 1024) } })
          );
          this.emit({
            type: 'ready',
            id: msg.id,
            device: 'wasm',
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
    terminate() {}
  }

  beforeEach(() => {
    terminateWhisperWorker();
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
    const progressEvents = [];

    const dl = await downloadWhisperModel((p) => progressEvents.push(p));
    expect(dl.device).toBe('wasm');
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
});
