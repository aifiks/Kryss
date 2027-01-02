import fs from 'fs';
import path from 'path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  handleDirectSend,
  aoSendingPagar,
} from '../../public/js/export-operations.js';
import { setLanguage } from '../../public/js/i18n.js';

const funn = (taxonName = 'Gråspurv', id = 1) => ({
  species: { taxonName, taxonId: id },
  count: 1,
  placeName: 'Herdla',
  placeId: 123,
  timestamp: `2026-08-26T09:0${id}:00`,
});

function lagKontrollertSseStraum() {
  const encoder = new TextEncoder();
  let controllerRef = null;
  const stream = new ReadableStream({
    start(controller) {
      controllerRef = controller;
    },
  });
  return {
    response: new Response(stream, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
    }),
    sendEvent(obj) {
      controllerRef.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
    },
    close() {
      controllerRef.close();
    },
  };
}

describe('tidtakar, framdrift og Avbryt-knapp på Send til AO-knappen', () => {
  let dom;
  let callbacks;

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    setLanguage('nn');
    localStorage.setItem('ao_username', 'observator@example.no');
    localStorage.setItem('ao_tokens', JSON.stringify({ ao3Cookies: { s: 'ok' }, ao3UserId: '42' }));
    localStorage.setItem('ao_direct_auto_clear', '0');

    document.body.innerHTML = `
      <div class="ao-direct-stack">
        <button class="btn btn-primary-action" id="ao-direct-btn">Publiser på AO</button>
        <div id="ao-direct-status" style="display:none;"></div>
      </div>
    `;
    dom = {
      aoDirectBtn: document.getElementById('ao-direct-btn'),
      aoDirectStatus: document.getElementById('ao-direct-status'),
    };
    callbacks = {
      doRenderObservations: vi.fn(),
      saveState: vi.fn(),
    };
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('startar sendinga med ein gong, tel opp tid og oppdaterer framdrift direkte på knappen utan boks under', async () => {
    const sse = lagKontrollertSseStraum();
    const fetchMock = vi.fn(async (url, opts) => {
      expect(url).toBe('/api/ao3-import');
      expect(opts.headers.Accept).toContain('text/event-stream');
      return sse.response;
    });
    vi.stubGlobal('fetch', fetchMock);

    const obs = [funn('Gråspurv', 1), funn('Kjøttmeis', 2), funn('Blåmeis', 3)];
    const sendPromise = handleDirectSend(obs, dom, callbacks);

    // Knappen er bytt ut med tidtakar + framdrift + Avbryt-knapp, og statusboksen under er skjult
    const sendingWrap = document.getElementById('ao-direct-sending');
    const textEl = sendingWrap.querySelector('.ao-direct-sending-text');
    const timerEl = sendingWrap.querySelector('.ao-direct-sending-timer');
    const cancelBtn = document.getElementById('ao-direct-cancel-btn');
    const progress = sendingWrap.querySelector('[role="progressbar"]');

    expect(dom.aoDirectBtn.hidden).toBe(true);
    expect(dom.aoDirectStatus.style.display).toBe('none');
    expect(sendingWrap).not.toBeNull();
    expect(textEl.textContent).toBe('Sender til AO: 0/3');
    expect(timerEl.textContent).toBe('0 s');
    expect(cancelBtn.textContent).toBe('Avbryt');
    expect(aoSendingPagar()).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Tidtakar tel oppover (ikkje nedteljing) medan sending pågår
    await vi.advanceTimersByTimeAsync(1000);
    expect(timerEl.textContent).toBe('1 s');
    await vi.advanceTimersByTimeAsync(2000);
    expect(timerEl.textContent).toBe('3 s');
    await vi.advanceTimersByTimeAsync(62000);
    expect(timerEl.textContent).toBe('1:05');

    // SSE-hendingar oppdaterer X/N og framdriftslinja direkte på knappen
    sse.sendEvent({ phase: 'importing', done: 1, total: 3, remaining: 2 });
    await vi.advanceTimersByTimeAsync(0);
    expect(textEl.textContent).toBe('Sender til AO: 1/3');
    expect(progress.getAttribute('aria-valuenow')).toBe('30');
    expect(dom.aoDirectStatus.style.display).toBe('none');

    sse.sendEvent({ phase: 'importing', done: 2, total: 3, remaining: 1 });
    await vi.advanceTimersByTimeAsync(0);
    expect(textEl.textContent).toBe('Sender til AO: 2/3');
    expect(progress.getAttribute('aria-valuenow')).toBe('60');

    sse.sendEvent({ phase: 'publishing', done: 3, total: 3 });
    await vi.advanceTimersByTimeAsync(0);
    expect(textEl.textContent).toBe('Publiserer 3/3 …');
    expect(progress.getAttribute('aria-valuenow')).toBe('95');

    sse.sendEvent({ phase: 'done', success: true, via: 'ao3', published: true, count: 3 });
    sse.close();
    await sendPromise;

    expect(document.getElementById('ao-direct-sending')).toBeNull();
    expect(dom.aoDirectBtn.hidden).toBe(false);
    expect(dom.aoDirectBtn.disabled).toBe(false);
    expect(aoSendingPagar()).toBe(false);
    expect(obs.every((o) => Boolean(o.sentTs))).toBe(true);
  });

  it('avbryt aktiv sending når brukaren trykkjer Avbryt før publisering og gjenopprettar knappen', async () => {
    let fangaSignal = null;
    const fetchMock = vi.fn((url, opts) => new Promise((_, reject) => {
      fangaSignal = opts.signal;
      opts.signal.addEventListener('abort', () => {
        const err = new Error('The user aborted a request.');
        err.name = 'AbortError';
        reject(err);
      });
    }));
    vi.stubGlobal('fetch', fetchMock);

    const obs = [funn('Gråspurv', 1), funn('Kjøttmeis', 2)];
    const sendPromise = handleDirectSend(obs, dom, callbacks);

    await vi.advanceTimersByTimeAsync(1000);
    expect(document.getElementById('ao-direct-sending')).not.toBeNull();
    expect(fangaSignal.aborted).toBe(false);

    document.getElementById('ao-direct-cancel-btn').click();
    await sendPromise;

    expect(fangaSignal.aborted).toBe(true);
    expect(document.getElementById('ao-direct-sending')).toBeNull();
    expect(dom.aoDirectBtn.hidden).toBe(false);
    expect(dom.aoDirectBtn.disabled).toBe(false);
    expect(dom.aoDirectStatus.style.display).toBe('none');
    expect(aoSendingPagar()).toBe(false);
    expect(obs[0].sentTs).toBeUndefined();
    expect(localStorage.getItem('ao_unresolved_send')).toBeNull();
  });

  it('varslar om å kontrollera AO dersom brukaren avbryt etter at publisering har starta', async () => {
    const encoder = new TextEncoder();
    let controllerRef = null;
    const stream = new ReadableStream({
      start(controller) {
        controllerRef = controller;
      },
    });
    const fetchMock = vi.fn(async (_url, opts) => {
      opts.signal.addEventListener('abort', () => {
        const err = new Error('The user aborted a request.');
        err.name = 'AbortError';
        try { controllerRef.error(err); } catch (_) { /* ignorer */ }
      });
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const obs = [funn('Gråspurv', 1)];
    const sendPromise = handleDirectSend(obs, dom, callbacks);

    controllerRef.enqueue(encoder.encode(`data: ${JSON.stringify({ phase: 'publishing', done: 1, total: 1 })}\n\n`));
    await vi.advanceTimersByTimeAsync(0);

    document.getElementById('ao-direct-cancel-btn').click();
    await sendPromise;

    expect(document.getElementById('ao-direct-sending')).toBeNull();
    expect(dom.aoDirectBtn.hidden).toBe(false);
    expect(dom.aoDirectStatus.style.display).toBe('block');
    expect(dom.aoDirectStatus.textContent).toContain('Kontroller funna hjå Artsobservasjoner');
  });

  it('koplar hovudsida, artsgruppesida, tommel-layout og full breidd på lokalitetsboksen i minikartet', () => {
    const mainJs = fs.readFileSync(path.resolve(__dirname, '../../public/js/main.js'), 'utf-8');
    const arterJs = fs.readFileSync(path.resolve(__dirname, '../../public/js/arter.js'), 'utf-8');
    const feltCss = fs.readFileSync(path.resolve(__dirname, '../../public/css/8-felt-layout.css'), 'utf-8');

    expect(mainJs).not.toContain('SEND_COUNTDOWN_MS');
    expect(arterJs).not.toContain('SEND_COUNTDOWN_MS');
    expect(feltCss).toMatch(/\.felt-sheet\s+\.section-handlinger\s+#ao-direct-sending\s*\{[^}]*order:\s*3;/s);
    expect(feltCss).toContain('body.layout-tommel.page-report[data-hand="left"] .felt-sheet .section-handlinger .ao-direct-sending-row');
    expect(feltCss).toMatch(/body\.layout-tommel\.page-report\s+#loc-pinned\.loc-pinned,[\s\S]*?max-width:\s*calc\(100%\s*-\s*16px\);/);
    expect(feltCss).not.toContain('max-width: calc(100% - 204px)');
  });
});
