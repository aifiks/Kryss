import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  markObservationsAo3Pending,
  resolveAo3PendingObservations,
  syncAo3PendingConfirmBanner,
} from '../../public/js/ao3-health.js';
import { handleCopyAo3, handleDirectSend } from '../../public/js/export-operations.js';
import { renderObservations } from '../../public/js/observations.js';

function setupExportDom() {
  document.body.innerHTML = `
    <fieldset class="section-main section-handlinger">
      <div class="export-row">
        <button class="btn btn-primary-action" id="ao-direct-btn">Publiser på AO</button>
        <button class="btn btn-secondary-action" id="copy-ao3-btn">Kopier &amp; åpne AO3-import</button>
        <div id="ao-direct-status" style="display:none;"></div>
      </div>
      <div id="obs-list"></div>
    </fieldset>
  `;
  return {
    aoDirectBtn: document.getElementById('ao-direct-btn'),
    copyAo3Btn: document.getElementById('copy-ao3-btn'),
    aoDirectStatus: document.getElementById('ao-direct-status'),
    obsListEl: document.getElementById('obs-list'),
  };
}

describe('ao3-health.js — Ingen AO3 oppe/nede-blokkering og fungerande to-stegs stadfesting', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('Publisering og eksport til AO3 utan førehandssjekk', () => {
    it('handleCopyAo3 kopierer og opnar AO3-import direkte utan oppe/nede-sjekk mot mobil.artsobservasjoner.no', async () => {
      const dom = setupExportDom();
      const writeText = vi.fn().mockResolvedValue(undefined);
      const replaceMock = vi.fn();
      const openSpy = vi.fn(() => ({
        opener: null,
        closed: false,
        location: { replace: replaceMock },
        close: vi.fn(),
      }));
      const fetchSpy = vi.fn(async (url) => {
        if (String(url).includes('mobil.artsobservasjoner.no')) {
          throw new Error('Skal ikkje gjera oppe/nede-sjekk mot AO3');
        }
        return new Response('{}', { status: 200 });
      });

      vi.stubGlobal('navigator', { clipboard: { writeText } });
      vi.stubGlobal('open', openSpy);
      vi.stubGlobal('fetch', fetchSpy);

      const obs = [{ species: { taxonName: 'Kråke' }, placeName: 'Heime', count: 2, timestamp: '2026-12-16T12:00:00' }];
      await handleCopyAo3(obs, dom);

      expect(openSpy).toHaveBeenCalledWith('about:blank', '_blank');
      expect(replaceMock).toHaveBeenCalledWith('https://mobil.artsobservasjoner.no/contribute/import');
      expect(obs[0].ao3PendingConfirm).toBe(true);
      expect(document.getElementById('ao3-health-banner')).toBeNull();
      expect(dom.copyAo3Btn.disabled).toBe(false);
    });

    it('handleDirectSend publiserer via AO3 utan oppe/nede-sjekk mot mobil.artsobservasjoner.no', async () => {
      const dom = setupExportDom();
      localStorage.setItem('ao_username', 'fugl@example.org');
      localStorage.setItem('ao_tokens', JSON.stringify({ ao3Cookies: { s: 'ok' }, ao3UserId: '42' }));

      const fetchSpy = vi.fn(async (url) => {
        if (String(url).includes('mobil.artsobservasjoner.no')) {
          throw new Error('Skal ikkje gjera oppe/nede-sjekk mot AO3');
        }
        if (url === '/api/ao3-import') {
          return new Response(JSON.stringify({ success: true, via: 'ao3', published: true, count: 1 }), { status: 200 });
        }
        return new Response('{}', { status: 200 });
      });
      vi.stubGlobal('fetch', fetchSpy);

      const obs = [{
        species: { taxonName: 'Havørn', taxonId: 4221 },
        placeName: 'Vik',
        placeId: 100,
        count: 1,
        timestamp: '2026-12-16T12:00:00',
      }];
      const callbacks = { doRenderObservations: vi.fn(), saveState: vi.fn() };

      await handleDirectSend(obs, dom, callbacks);

      expect(fetchSpy).toHaveBeenCalledWith('/api/ao3-import', expect.objectContaining({ method: 'POST' }));
      expect(obs[0].sentTs).toBeTruthy();
      expect(document.getElementById('ao3-health-banner')).toBeNull();
    });
  });

  describe('To-stegs stadfesting etter eksport/publisering', () => {
    it('set status til ventar på stadfesting og støttar både stadfesting og feil-tilbakestilling utan datatap', async () => {
      const dom = setupExportDom();
      const obs = [
        { species: { taxonName: 'Havørn' }, placeName: 'Vik', count: 1, timestamp: '2026-12-16T12:00:00' },
      ];
      const saveState = vi.fn();
      const doRenderObservations = vi.fn();
      const appendSentBatch = vi.fn();

      // Simuler eksportert til AO3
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

    it('renderObservations viser ventar-på-stadfesting-merke og held AO3-knappane aktive', () => {
      window.matchMedia = vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
      const dom = setupExportDom();

      const obs = [
        { species: { taxonName: 'Havørn' }, placeName: 'Vik', count: 1, timestamp: '2026-12-16T12:00:00', ao3PendingConfirm: true },
      ];
      renderObservations(obs, dom.obsListEl, { copyAo3Btn: dom.copyAo3Btn, aoDirectBtn: dom.aoDirectBtn }, vi.fn());

      const badge = dom.obsListEl.querySelector('.obs-ao3-pending-badge');
      expect(badge).not.toBeNull();
      expect(badge.title).toBe('Sendt til AO3 – ventar på stadfesting');
      expect(dom.copyAo3Btn.disabled).toBe(false);
      expect(dom.aoDirectBtn.disabled).toBe(false);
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
