import fs from 'fs';
import path from 'path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  handleDirectSend,
  aoSendingPagar,
  avbrytAktivSendNedteljing,
  SEND_COUNTDOWN_MS,
} from '../../public/js/export-operations.js';
import { setLanguage } from '../../public/js/i18n.js';

const funn = (taxonName = 'Gråspurv') => ({
  species: { taxonName, taxonId: 1 },
  count: 1,
  placeName: 'Herdla',
  placeId: 123,
  timestamp: '2026-08-26T09:00:00',
});

describe('tidtakar med framdrift og avbryt-knapp ved Send til AO', () => {
  let dom;
  let callbacks;
  let fetchMock;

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
    fetchMock = vi.fn(async (url) => {
      if (url === '/api/ao3-import') {
        return new Response(JSON.stringify({ success: true, via: 'ao3', published: true, count: 1 }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    avbrytAktivSendNedteljing();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('endrar knappen til tidtakar med framdrift og Avbryt-knapp, og sender først når tida går ut', async () => {
    const obs = [funn()];
    const sendPromise = handleDirectSend(obs, dom, callbacks, { countdownMs: SEND_COUNTDOWN_MS });

    const countdown = document.getElementById('ao-direct-countdown');
    const progress = countdown.querySelector('[role="progressbar"]');
    const fill = countdown.querySelector('.ao-direct-countdown-fill');
    const bar = countdown.querySelector('.ao-direct-countdown-bar');
    const cancelBtn = document.getElementById('ao-direct-cancel-btn');

    expect(dom.aoDirectBtn.hidden).toBe(true);
    expect(countdown).not.toBeNull();
    expect(countdown.textContent).toContain('Sender om 3 s');
    expect(cancelBtn.textContent).toBe('Avbryt');
    expect(progress.getAttribute('aria-valuenow')).toBe('0');
    expect(aoSendingPagar()).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();

    // Etter 1 sekund: 2 s att og ~33 % framdrift
    await vi.advanceTimersByTimeAsync(1000);
    expect(countdown.textContent).toContain('Sender om 2 s');
    expect(Number(progress.getAttribute('aria-valuenow'))).toBeGreaterThanOrEqual(30);
    expect(fill.style.width).not.toBe('0%');
    expect(bar.style.width).not.toBe('0%');
    expect(fetchMock).not.toHaveBeenCalled();

    // Etter 2 sekund: 1 s att og ~67 % framdrift
    await vi.advanceTimersByTimeAsync(1000);
    expect(countdown.textContent).toContain('Sender om 1 s');
    expect(Number(progress.getAttribute('aria-valuenow'))).toBeGreaterThanOrEqual(65);
    expect(fetchMock).not.toHaveBeenCalled();

    // Når tida går ut (3 s): nedteljaren forsvinn og sendinga går til AO
    await vi.advanceTimersByTimeAsync(1000);
    await sendPromise;

    expect(document.getElementById('ao-direct-countdown')).toBeNull();
    expect(dom.aoDirectBtn.hidden).toBe(false);
    expect(fetchMock).toHaveBeenCalledWith('/api/ao3-import', expect.objectContaining({ method: 'POST' }));
    expect(obs[0].sentTs).toBeTruthy();
    expect(aoSendingPagar()).toBe(false);
  });

  it('stoppar sendinga og gjenopprettar knappen ved trykk på Avbryt', async () => {
    const obs = [funn()];
    const sendPromise = handleDirectSend(obs, dom, callbacks, { countdownMs: SEND_COUNTDOWN_MS });

    await vi.advanceTimersByTimeAsync(1000);
    expect(document.getElementById('ao-direct-countdown')).not.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();

    document.getElementById('ao-direct-cancel-btn').click();
    await sendPromise;

    expect(document.getElementById('ao-direct-countdown')).toBeNull();
    expect(dom.aoDirectBtn.hidden).toBe(false);
    expect(dom.aoDirectBtn.disabled).toBe(false);
    expect(aoSendingPagar()).toBe(false);

    // Sjølv om meir tid går, skal ingenting sendast
    await vi.advanceTimersByTimeAsync(5000);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(obs[0].sentTs).toBeUndefined();
  });

  it('avbryt nedteljinga ved Escape-tasten utan å senda', async () => {
    const obs = [funn()];
    const sendPromise = handleDirectSend(obs, dom, callbacks, { countdownMs: SEND_COUNTDOWN_MS });

    expect(document.getElementById('ao-direct-countdown')).not.toBeNull();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await sendPromise;

    expect(document.getElementById('ao-direct-countdown')).toBeNull();
    expect(dom.aoDirectBtn.hidden).toBe(false);
    expect(dom.aoDirectBtn.disabled).toBe(false);

    await vi.advanceTimersByTimeAsync(5000);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('koplar både hovudsida og artsgruppesida til nedteljingstidtakaren og tommel-layout', () => {
    const mainJs = fs.readFileSync(path.resolve(__dirname, '../../public/js/main.js'), 'utf-8');
    const arterJs = fs.readFileSync(path.resolve(__dirname, '../../public/js/arter.js'), 'utf-8');
    const feltCss = fs.readFileSync(path.resolve(__dirname, '../../public/css/8-felt-layout.css'), 'utf-8');

    expect(mainJs).toContain('countdownMs: SEND_COUNTDOWN_MS');
    expect(arterJs).toContain('countdownMs: SEND_COUNTDOWN_MS');
    expect(feltCss).toMatch(/\.felt-sheet\s+\.section-handlinger\s+#ao-direct-countdown\s*\{[^}]*order:\s*3;/s);
    expect(feltCss).toContain('body.layout-tommel.page-report[data-hand="left"] .felt-sheet .section-handlinger .ao-direct-countdown-row');
  });
});
