import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  checkAo3Availability,
  runAo3PreflightCheck,
  markObservationsAo3Pending,
  resolveAo3PendingObservations,
  syncAo3PendingConfirmBanner,
} from '../../public/js/ao3-health.js';
import { handleCopyAo3 } from '../../public/js/export-operations.js';
import { renderObservations } from '../../public/js/observations.js';

function setupExportDom() {
  document.body.innerHTML = `
    <fieldset class="section-main section-handlinger">
      <div class="export-row">
        <button class="btn btn-primary-action" id="ao-direct-btn">Publiser på AO</button>
        <button class="btn btn-secondary-action" id="copy-ao3-btn">Kopier &amp; åpne AO3-import</button>
      </div>
      <div id="obs-list"></div>
    </fieldset>
  `;
  return {
    aoDirectBtn: document.getElementById('ao-direct-btn'),
    copyAo3Btn: document.getElementById('copy-ao3-btn'),
    obsListEl: document.getElementById('obs-list'),
  };
}

describe('ao3-health.js — Førehandssjekk og to-stegs stadfesting mot AO3', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('checkAo3Availability', () => {
    it('kallar mobil.artsobservasjoner.no/core/Sightings med credentials: omit og cache: no-store', async () => {
      const fetchMock = vi.fn(async () => ({ status: 401 }));
      const res = await checkAo3Availability({ fetchImpl: fetchMock });

      expect(res).toEqual({ available: true, status: 401 });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [calledUrl, calledInit] = fetchMock.mock.calls[0];
      expect(calledUrl).toMatch(/^https:\/\/mobil\.artsobservasjoner\.no\/core\/Sightings\?time=\d+$/);
      expect(calledInit.method).toBe('GET');
      expect(calledInit.credentials).toBe('omit');
      expect(calledInit.cache).toBe('no-store');
      expect(calledInit.signal).toBeDefined();
    });

    it.each([200, 204, 401, 403, 405])('reknar HTTP %i som tilgjengeleg', async (status) => {
      const fetchMock = vi.fn(async () => ({ status }));
      const res = await checkAo3Availability({ fetchImpl: fetchMock });
      expect(res).toEqual({ available: true, status });
    });

    it('returnerer server_error med traceId ved 500 JSON-feil', async () => {
      const fetchMock = vi.fn(async () => ({
        status: 500,
        json: async () => ({ title: 'Error', status: 500, traceId: '00-abc123-xyz-00' }),
      }));
      const res = await checkAo3Availability({ fetchImpl: fetchMock });
      expect(res).toEqual({
        available: false,
        reason: 'server_error',
        status: 500,
        traceId: '00-abc123-xyz-00',
      });
    });

    it('returnerer server_error med traceId: null når 500-respons ikkje har gyldig JSON', async () => {
      const fetchMock = vi.fn(async () => ({
        status: 502,
        json: async () => { throw new Error('invalid json'); },
      }));
      const res = await checkAo3Availability({ fetchImpl: fetchMock });
      expect(res).toEqual({
        available: false,
        reason: 'server_error',
        status: 502,
        traceId: null,
      });
    });

    it('returnerer unreachable ved tidsavbrot (AbortError) eller nettverksfeil (TypeError)', async () => {
      const abortErr = new DOMException('The operation was aborted', 'AbortError');
      const resAbort = await checkAo3Availability({
        fetchImpl: vi.fn(async () => { throw abortErr; }),
      });
      expect(resAbort).toEqual({
        available: false,
        reason: 'unreachable',
        status: 0,
        traceId: null,
      });

      const resNet = await checkAo3Availability({
        fetchImpl: vi.fn(async () => { throw new TypeError('Failed to fetch'); }),
      });
      expect(resNet).toEqual({
        available: false,
        reason: 'unreachable',
        status: 0,
        traceId: null,
      });
    });
  });

  describe('runAo3PreflightCheck og blokkering/omprøving i UI', () => {
    it('viser lastetilstand, deaktiverer knappar ved 500 med traceId og lèt brukaren prøva på nytt', async () => {
      const dom = setupExportDom();
      const obs = [{ species: { taxonName: 'Havørn' }, count: 1, timestamp: '2026-12-16T12:00:00' }];

      let resolveFirst;
      const checkFn = vi.fn()
        .mockImplementationOnce(() => new Promise((r) => { resolveFirst = r; }))
        .mockImplementationOnce(async () => ({ available: true, status: 401 }));

      const firstPromise = runAo3PreflightCheck(dom, { observations: obs, checkFn, blockDirectBtn: true });
      const banner = document.getElementById('ao3-health-banner');
      expect(banner.textContent).toContain('Sjekkar tilgjenge hos Artsobservasjoner…');

      resolveFirst({ available: false, reason: 'server_error', status: 500, traceId: 'trace-999' });
      const res1 = await firstPromise;
      expect(res1.available).toBe(false);
      expect(dom.copyAo3Btn.disabled).toBe(true);
      expect(dom.copyAo3Btn.dataset.ao3Blocked).toBe('true');
      expect(dom.aoDirectBtn.disabled).toBe(true);
      expect(banner.textContent).toContain('serverfeil (500)');
      expect(banner.textContent).toContain('trace-999');

      // Klikk «Prøv sjekk på nytt»
      const retryBtn = document.getElementById('ao3-retry-health-btn');
      expect(retryBtn.textContent).toBe('Prøv sjekk på nytt');
      retryBtn.click();
      await vi.waitFor(() => {
        expect(dom.copyAo3Btn.disabled).toBe(false);
      });
      expect(dom.copyAo3Btn.dataset.ao3Blocked).toBeUndefined();
      expect(dom.aoDirectBtn.disabled).toBe(false);
      expect(banner.style.display).toBe('none');
    });
  });

  describe('To-stegs stadfesting etter eksport/publisering', () => {
    it('blokkerer handleCopyAo3 dersom helsesjekken feilar', async () => {
      const dom = setupExportDom();
      const openSpy = vi.fn();
      vi.stubGlobal('window', { ...window, open: openSpy });

      const obs = [{ species: { taxonName: 'Kråke' }, placeName: 'Heime', count: 2, timestamp: '2026-12-16T12:00:00' }];
      await handleCopyAo3(obs, dom, {
        checkAo3Fn: async () => ({ available: false, reason: 'server_error', status: 500, traceId: 'err-1' }),
      });

      expect(openSpy).not.toHaveBeenCalled();
      expect(obs[0].ao3PendingConfirm).toBeUndefined();
      expect(obs[0].sentTs).toBeUndefined();
      expect(dom.copyAo3Btn.disabled).toBe(true);
    });

    it('set status til ventar på stadfesting og støttar både stadfesting og feil-tilbakestilling utan datatap', async () => {
      const dom = setupExportDom();
      const obs = [
        { species: { taxonName: 'Havørn' }, placeName: 'Vik', count: 1, timestamp: '2026-12-16T12:00:00' },
      ];
      const saveState = vi.fn();
      const doRenderObservations = vi.fn();
      const appendSentBatch = vi.fn();

      // Simuler eksportert til AO3 (available === true)
      markObservationsAo3Pending(obs);
      expect(obs[0].ao3PendingConfirm).toBe(true);
      expect(obs[0].sentTs).toBeUndefined();

      syncAo3PendingConfirmBanner(obs, dom, { saveState, doRenderObservations, appendSentBatch });
      const confirmBanner = document.getElementById('ao3-confirm-banner');
      expect(confirmBanner.style.display).toBe('block');
      expect(confirmBanner.textContent).toContain('Sendt til AO3 – ventar på stadfesting');

      // Test 1: Brukaren vel «Lagring feila i AO3 – behald som ikkje levert»
      document.getElementById('ao3-confirm-failed-btn').click();
      expect(obs).toHaveLength(1);
      expect(obs[0].ao3PendingConfirm).toBeUndefined();
      expect(obs[0].sentTs).toBeUndefined();
      expect(appendSentBatch).not.toHaveBeenCalled();
      expect(saveState).toHaveBeenCalledTimes(1);

      // Test 2: Marker på nytt og vel «Stadfest at funna er lagra i AO3»
      markObservationsAo3Pending(obs);
      syncAo3PendingConfirmBanner(obs, dom, { saveState, doRenderObservations, appendSentBatch });
      document.getElementById('ao3-confirm-saved-btn').click();
      expect(obs[0].ao3PendingConfirm).toBeUndefined();
      expect(obs[0].sentTs).toBeTruthy();
      expect(appendSentBatch).toHaveBeenCalledTimes(1);
      expect(document.getElementById('ao3-confirm-banner').style.display).toBe('none');
    });

    it('renderObservations viser ventar-på-stadfesting-merke og respekterer ao3Blocked', () => {
      window.matchMedia = vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
      const dom = setupExportDom();
      dom.copyAo3Btn.dataset.ao3Blocked = 'true';
      dom.aoDirectBtn.dataset.ao3Blocked = 'true';

      const obs = [
        { species: { taxonName: 'Havørn' }, placeName: 'Vik', count: 1, timestamp: '2026-12-16T12:00:00', ao3PendingConfirm: true },
      ];
      renderObservations(obs, dom.obsListEl, { copyAo3Btn: dom.copyAo3Btn, aoDirectBtn: dom.aoDirectBtn }, vi.fn());

      const badge = dom.obsListEl.querySelector('.obs-ao3-pending-badge');
      expect(badge).not.toBeNull();
      expect(badge.title).toBe('Sendt til AO3 – ventar på stadfesting');
      expect(dom.copyAo3Btn.disabled).toBe(true);
      expect(dom.aoDirectBtn.disabled).toBe(true);
    });
  });

  describe('resolveAo3PendingObservations', () => {
    it('gjer ingenting når ingen observasjonar ventar på stadfesting', () => {
      const saveState = vi.fn();
      const updated = resolveAo3PendingObservations([{ species: { taxonName: 'Kråke' } }], true, { saveState });
      expect(updated).toEqual([]);
      expect(saveState).not.toHaveBeenCalled();
    });
  });
});
