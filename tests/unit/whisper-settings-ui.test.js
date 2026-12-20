import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { initWhisperSettingsUI } from '../../public/js/whisper-settings-ui.js';
import {
  WHISPER_MODEL_ID,
  WHISPER_REC_DIAG_KEY,
  WHISPER_WORKER_DIAG_KEY,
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
        const isWasm = msg.modelVariant === 'wasm-q8' || msg.preferredDevice === 'wasm';
        queueMicrotask(() => {
          this.emit({
            type: 'progress',
            id: msg.id,
            percent: 45,
            loadedBytes: 36 * 1024 * 1024,
            totalBytes: 80 * 1024 * 1024,
          });
          cacheStore.get(TRANSFORMERS_CACHE_NAME).set(
            `https://huggingface.co/${WHISPER_MODEL_ID}/resolve/main/${isWasm ? 'model_quantized.onnx' : 'decoder_model_merged_q4.onnx'}`,
            new Response('onnx', { headers: { 'content-length': String(80 * 1024 * 1024) } }),
          );
          this.emit({
            type: 'ready',
            id: msg.id,
            device: isWasm ? 'wasm' : 'webgpu',
            dtype: isWasm ? 'q8' : 'fp32/q4',
            variantId: isWasm ? 'wasm-q8' : 'webgpu-fp32-q4',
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
    expect(sizeInfo.textContent).toContain('GPU (WebGPU');
    expect(deleteBtn.style.display).toBe('');
    expect(deleteBtn.textContent).toBe('Slett modell');
    expect(downloadBtn.style.display).toBe('none');

    deleteBtn.click();
    await new Promise((r) => setTimeout(r, 20));

    expect(statusText.textContent).toBe('Ikkje lasta ned');
    expect(deleteBtn.style.display).toBe('none');
    expect(downloadBtn.style.display).toBe('');
  });

  it('viser per-modell-liste med status, Aktiv-merke, Bruk-knapp og individuell Slett-knapp', async () => {
    document.body.innerHTML = `
      <input type="checkbox" id="tale-kommandoer" />
      <section id="whisper-settings-section">
        <span id="whisper-status-badge" data-status="not_downloaded">
          <span id="whisper-status-text"></span>
        </span>
        <div id="whisper-size-info"></div>
        <div id="whisper-diag-info"></div>
        <div id="whisper-rec-diag-info"></div>
        <div id="whisper-models-list"></div>
        <div id="whisper-progress-wrap" style="display:none;">
          <div id="whisper-progress-bar"></div>
          <div id="whisper-progress-text"></div>
        </div>
        <div id="whisper-error-box"></div>
      </section>
    `;

    initWhisperSettingsUI(document);
    await new Promise((r) => setTimeout(r, 15));

    const list = document.getElementById('whisper-models-list');
    const rows = list.querySelectorAll('.whisper-model-row');
    expect(rows.length).toBe(2);
    expect(rows[0].dataset.variantId).toBe('webgpu-fp32-q4');
    expect(rows[0].textContent).toContain('GPU · WebGPU (fp32/q4)');
    expect(rows[0].textContent).toContain('Tilrådd');
    expect(rows[0].textContent).toContain('~200 MB');
    expect(rows[1].dataset.variantId).toBe('wasm-q8');
    expect(rows[1].textContent).toContain('CPU · WASM (q8)');
    expect(rows[1].textContent).toContain('Alternativ');
    expect(rows[1].textContent).toContain('problem med WebGPU (fp32/q4)');
    expect(list.textContent).not.toContain('GPU · WebGPU (fp32)');
    expect(list.textContent).toContain('Ikkje lasta ned');

    // Last ned CPU · WASM (q8)
    const dlWasmBtn = list.querySelector('button[data-action="download"][data-variant-id="wasm-q8"]');
    expect(dlWasmBtn).toBeTruthy();
    dlWasmBtn.click();
    await new Promise((r) => setTimeout(r, 25));

    const wasmRow = list.querySelector('.whisper-model-row[data-variant-id="wasm-q8"]');
    expect(wasmRow.textContent).toContain('Aktiv');
    expect(wasmRow.textContent).toContain('Lasta ned');
    const delWasmBtn = wasmRow.querySelector('button[data-action="delete"]');
    expect(delWasmBtn).toBeTruthy();

    // Slett CPU · WASM (q8)
    delWasmBtn.click();
    await new Promise((r) => setTimeout(r, 25));

    const wasmRowAfter = list.querySelector('.whisper-model-row[data-variant-id="wasm-q8"]');
    expect(wasmRowAfter.textContent).toContain('Ikkje lasta ned');
    expect(wasmRowAfter.querySelector('.whisper-model-active-badge')).toBeNull();
  });

  it('viser workerStatus (idle/transcribing/error) og køyretid per søk i debug-visinga', async () => {
    store[WHISPER_REC_DIAG_KEY] = JSON.stringify({
      rawDurationMs: 740,
      trimmedDurationMs: 520,
      peak: 0.42,
      rms: 0.085,
      blobSize: 4096,
      source: 'pcm',
    });
    store[WHISPER_WORKER_DIAG_KEY] = JSON.stringify({
      workerStatus: 'transcribing',
      workerId: 1,
      sessionLoaded: true,
      attemptCount: 2,
      numThreads: 1,
      crossOriginIsolated: false,
      hasSharedArrayBuffer: false,
      history: [
        { attempt: 2, workerId: 1, status: 'transcribing', sessionReused: true, durationMs: null },
        { attempt: 1, workerId: 1, status: 'idle', sessionReused: false, durationMs: 420 },
      ],
    });

    document.body.innerHTML = `
      <input type="checkbox" id="tale-kommandoer" />
      <section id="whisper-settings-section">
        <span id="whisper-status-badge" data-status="not_downloaded">
          <span id="whisper-status-text"></span>
        </span>
        <div id="whisper-size-info"></div>
        <div id="whisper-diag-info"></div>
        <div id="whisper-rec-diag-info"></div>
        <div id="whisper-worker-diag-info"></div>
        <div id="whisper-models-list"></div>
        <div id="whisper-error-box"></div>
      </section>
    `;

    initWhisperSettingsUI(document);
    await new Promise((r) => setTimeout(r, 15));

    const recDiagEl = document.getElementById('whisper-rec-diag-info');
    expect(recDiagEl.style.display).toBe('block');
    expect(recDiagEl.textContent).toContain('740 ms → 520 ms');
    expect(recDiagEl.textContent).toContain('peak 0.4200 / rms 0.0850');
    expect(recDiagEl.textContent).toContain('pcm (4096 B)');
    expect(recDiagEl.textContent).not.toContain('mik:');

    const workerDiagEl = document.getElementById('whisper-worker-diag-info');
    expect(workerDiagEl.style.display).toBe('block');
    expect(workerDiagEl.textContent).toContain('Worker: transcribing');
    expect(workerDiagEl.textContent).toContain('#1');
    expect(workerDiagEl.textContent).toContain('økt lasta');
    expect(workerDiagEl.textContent).toContain('1 tråd');
    expect(workerDiagEl.textContent).toContain('#2: transcribing… (gjenbrukt)');
    expect(workerDiagEl.textContent).toContain('#1: 420 ms (ny)');
  });

  it('viser mikrofonveljar med Auto innebygd, Standard og funne mikrofonar, og lagrar valet lokalt', async () => {
    const stopSpy = vi.fn();
    let granted = false;
    const enumerateDevices = vi.fn(async () => {
      if (!granted) {
        return [{ kind: 'audioinput', deviceId: '', label: '' }];
      }
      return [
        { kind: 'audioinput', deviceId: 'default', label: 'Default' },
        { kind: 'audioinput', deviceId: 'bt-1', label: 'Volvo Hands-Free' },
        { kind: 'audioinput', deviceId: 'spk-1', label: 'Speakerphone' },
      ];
    });
    const getUserMedia = vi.fn(async () => {
      granted = true;
      return {
        getTracks: () => [{ stop: stopSpy }],
        getAudioTracks: () => [{ stop: stopSpy }],
      };
    });

    vi.stubGlobal('navigator', {
      mediaDevices: {
        enumerateDevices,
        getUserMedia,
      },
    });

    document.body.innerHTML = `
      <input type="checkbox" id="tale-kommandoer" />
      <section id="whisper-settings-section">
        <span id="whisper-status-badge" data-status="not_downloaded">
          <span id="whisper-status-text"></span>
        </span>
        <div id="whisper-size-info"></div>
        <div id="whisper-models-list"></div>
        <div id="whisper-error-box"></div>
        <div id="whisper-mic-setting">
          <select id="whisper-mic-select"></select>
          <button type="button" id="whisper-mic-refresh-btn"></button>
          <p id="whisper-mic-status"></p>
        </div>
      </section>
    `;

    initWhisperSettingsUI(document);
    await new Promise((r) => setTimeout(r, 15));

    const select = document.getElementById('whisper-mic-select');
    const refreshBtn = document.getElementById('whisper-mic-refresh-btn');
    const statusEl = document.getElementById('whisper-mic-status');

    // Standardval er auto_internal
    expect(select.value).toBe('auto_internal');
    expect(select.options.length).toBe(2);

    // Klikk «Finn mikrofonar» -> ber om løyve, slepp sporet straks, og listar namngitte einingar
    refreshBtn.click();
    await new Promise((r) => setTimeout(r, 20));

    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(stopSpy).toHaveBeenCalledTimes(1);
    expect(select.options.length).toBe(4);
    // Innebygd mikrofon kjem før Bluetooth i lista
    expect(select.options[2].textContent).toBe('Speakerphone');
    expect(select.options[3].textContent).toBe('Volvo Hands-Free');
    expect(statusEl.textContent).toContain('2');

    // Vel spesifikk mikrofon og sjekk at ho blir lagra i localStorage
    select.value = 'device:spk-1';
    select.dispatchEvent(new Event('change'));
    expect(JSON.parse(store.kryss_mic_preference_v1)).toEqual({
      mode: 'device',
      deviceId: 'spk-1',
      label: 'Speakerphone',
    });

    // Vel Standard (systemval)
    select.value = 'default';
    select.dispatchEvent(new Event('change'));
    expect(JSON.parse(store.kryss_mic_preference_v1)).toEqual({
      mode: 'default',
      deviceId: '',
      label: '',
    });
  });
});
