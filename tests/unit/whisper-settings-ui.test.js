import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { initWhisperSettingsUI } from '../../public/js/whisper-settings-ui.js';
import {
  WHISPER_MODEL_ID,
  TRANSFORMERS_CACHE_NAME,
  WHISPER_RUNTIME_CACHE_NAME,
  terminateWhisperWorker,
  _setWhisperWorkerFactoryForTests,
} from '../../public/js/whisper-manager.js';

describe('whisper-settings-ui (Offline taleattkjenning)', () => {
  let store;
  let cacheStore;

  class MockWorker {
    constructor() {
      this.listeners = new Set();
    }
    addEventListener(type, fn) {
      if (type === 'message') this.listeners.add(fn);
    }
    emit(data) {
      for (const fn of this.listeners) fn({ data });
    }
    postMessage(msg) {
      if (msg.type === 'preload') {
        queueMicrotask(() => {
          this.emit({
            type: 'progress',
            id: msg.id,
            percent: 45,
            loadedBytes: 36 * 1024 * 1024,
            totalBytes: 80 * 1024 * 1024,
          });
          cacheStore.get(TRANSFORMERS_CACHE_NAME).set(
            `https://huggingface.co/${WHISPER_MODEL_ID}/resolve/main/model_quantized.onnx`,
            new Response('onnx', { headers: { 'content-length': String(80 * 1024 * 1024) } }),
          );
          this.emit({
            type: 'ready',
            id: msg.id,
            device: 'wasm',
            totalBytes: 80 * 1024 * 1024,
          });
        });
      } else if (msg.type === 'unload') {
        queueMicrotask(() => this.emit({ type: 'unloaded', id: msg.id }));
      }
    }
    terminate() {}
  }

  beforeEach(() => {
    terminateWhisperWorker();
    store = { app_language_v1: 'nn' };
    cacheStore = new Map([
      [TRANSFORMERS_CACHE_NAME, new Map()],
      [WHISPER_RUNTIME_CACHE_NAME, new Map()],
    ]);

    vi.stubGlobal('localStorage', {
      getItem: vi.fn((k) => store[k] ?? null),
      setItem: vi.fn((k, v) => { store[k] = String(v); }),
      removeItem: vi.fn((k) => { delete store[k]; }),
    });

    vi.stubGlobal('caches', {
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

    document.body.innerHTML = `
      <input type="checkbox" id="tale-kommandoer" />
      <section id="whisper-settings-section">
        <span id="whisper-status-badge" data-status="not_downloaded">
          <span id="whisper-status-text"></span>
        </span>
        <div id="whisper-size-info"></div>
        <div id="whisper-progress-wrap" style="display:none;">
          <div id="whisper-progress-bar"></div>
          <div id="whisper-progress-text"></div>
        </div>
        <button type="button" id="whisper-download-btn"></button>
        <button type="button" id="whisper-delete-btn" style="display:none;"></button>
        <div id="whisper-error-box"></div>
      </section>
    `;
  });

  afterEach(() => {
    terminateWhisperWorker();
    _setWhisperWorkerFactoryForTests(null);
    vi.unstubAllGlobals();
  });

  it('viser status «Ikkje lasta ned», oppdaterer fremdrift ved nedlasting til «Klar til bruk offline» og sletter med «Slett modell»', async () => {
    initWhisperSettingsUI(document);
    await new Promise((r) => setTimeout(r, 10));

    const statusText = document.getElementById('whisper-status-text');
    const sizeInfo = document.getElementById('whisper-size-info');
    const downloadBtn = document.getElementById('whisper-download-btn');
    const deleteBtn = document.getElementById('whisper-delete-btn');

    expect(statusText.textContent).toBe('Ikkje lasta ned');
    expect(deleteBtn.style.display).toBe('none');

    downloadBtn.click();
    await new Promise((r) => setTimeout(r, 20));

    expect(statusText.textContent).toBe('Klar til bruk offline');
    expect(sizeInfo.textContent).toContain('Lagra lokalt: ca. 80,0 MB');
    expect(sizeInfo.textContent).toContain('CPU (WASM');
    expect(deleteBtn.style.display).toBe('');
    expect(deleteBtn.textContent).toBe('Slett modell');
    expect(downloadBtn.style.display).toBe('none');

    deleteBtn.click();
    await new Promise((r) => setTimeout(r, 20));

    expect(statusText.textContent).toBe('Ikkje lasta ned');
    expect(deleteBtn.style.display).toBe('none');
    expect(downloadBtn.style.display).toBe('');
  });
});
