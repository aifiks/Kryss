// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';

const fellesturAktivMock = vi.fn(() => null);

vi.mock('../../public/js/offline-db.js', () => ({
  isOfflineMode: () => false,
}));

vi.mock('../../public/js/fellestur-client.js', () => ({
  hentAktivFellestur: () => fellesturAktivMock(),
}));

vi.mock('../../public/js/storage.js', () => ({
  lesArbeidslisteForOverforing: () => [],
  lesPrivatArbeidsliste: () => [],
  speciesDisplayName: (s) => s?.taxonName || 'Gråmåse',
  activityDisplayName: (a) => a,
  ageDisplayName: (a) => a,
  genderDisplayName: (g) => g,
  unitDisplayName: (u) => u,
  discoveryMethodDisplayName: (d) => d,
}));

vi.mock('../../public/js/arbeidsliste-lokal.js', () => ({
  aktivInnhentetListe: () => null,
  apneInnhentetListe: async (fn) => fn(),
  lagreInnhentetKopi: () => ({}),
  lesInnhentetListe: () => ({ kopi: { id: 'lokal-1' }, liste: { observations: [] } }),
  lukkInnhentetListe: () => {},
}));

vi.mock('../../public/js/arbeidsliste-sesjon.js', () => ({
  OVERFORING_API: '/api/arbeidsliste-overforing',
  KONTOKONTEKST_ENDRET: 'ao-kontokontekst-endret',
  kontoKontekst: () => ({ brukernavn: 'test@example.com' }),
  sammeKontoKontekst: () => true,
  lesOverforingssesjon: () => ({ token: 'tok-1', eier: 'eier-1', alias: 'test@example.com' }),
  lagreOverforingssesjon: () => true,
  erOverforingskontoendring: () => false,
}));

import { setLanguage } from '../../public/js/i18n.js';
import { initArbeidslisteOverforing } from '../../public/js/arbeidsliste-overforing.js';

function byggDom() {
  document.body.innerHTML = `
    <details id="header-menu" open>
      <summary>Meny</summary>
      <button id="arbeidsliste-overfor" type="button">Overfør</button>
      <button id="arbeidsliste-hent" type="button">Hent</button>
      <button id="arbeidsliste-lokal" type="button">Lokal</button>
    </details>
    <dialog id="arbeidsliste-dialog" class="arbeidsliste-dialog">
      <p id="arbeidsliste-konto"></p>
      <p id="arbeidsliste-info"></p>
      <p id="arbeidsliste-status" role="status"></p>
      <div class="arbeidsliste-knapper">
        <button type="button" id="arbeidsliste-logg-inn">Stadfest</button>
        <button type="button" id="arbeidsliste-lagre" hidden>Lagra</button>
        <button type="button" id="arbeidsliste-forhandsvis" hidden>Førehandsvis</button>
        <button type="button" id="arbeidsliste-slett" hidden>Slett</button>
      </div>
      <p id="arbeidsliste-advarsel" hidden></p>
      <ul id="arbeidsliste-rader"></ul>
      <div class="arbeidsliste-bunn">
        <button type="button" id="arbeidsliste-ta-inn" hidden>Hent inn</button>
        <button type="button" id="arbeidsliste-avbryt">Lat att</button>
      </div>
    </dialog>
  `;
  const dlg = document.getElementById('arbeidsliste-dialog');
  dlg.showModal = function () { this.open = true; this.setAttribute('open', ''); };
  dlg.close = function () { this.open = false; this.removeAttribute('open'); };
}

async function flush() {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
}

describe('arbeidsliste-overforing fellestur-dialog', () => {
  beforeEach(async () => {
    fellesturAktivMock.mockReset();
    localStorage.clear();
    await setLanguage('nn');
    byggDom();
    global.matchMedia = vi.fn(() => ({ matches: false }));
    const kopi = {
      id: 'k1',
      antall: 1,
      kilde: 'Datamaskin',
      fraDato: '2026-12-22',
      tilDato: '2026-12-22',
      lagretTs: Math.floor(Date.now() / 1000),
    };
    global.fetch = vi.fn(async (url) => {
      const s = String(url);
      if (s.endsWith('/status')) return { ok: true, status: 200, json: async () => ({ aktiv: true }) };
      if (s.endsWith('/innhold')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            kopi,
            liste: { observations: [{ species: { taxonName: 'Gråmåse' }, count: 1 }] },
          }),
        };
      }
      return { ok: true, status: 200, json: async () => ({ kopi }) };
    });
  });

  it('viser eigen dialog ved aktiv fellestur når ein trykkjer Hent inn i Lista di', async () => {
    fellesturAktivMock.mockReturnValue({ kode: 'TUR1' });
    const varsle = vi.fn();
    initArbeidslisteOverforing({
      synligeFunn: () => [],
      listeEndret: vi.fn(),
      varsle,
      sendingPagar: () => false,
    });

    document.getElementById('arbeidsliste-hent').click();
    await flush();

    const taInn = document.getElementById('arbeidsliste-ta-inn');
    expect(taInn.hidden).toBe(false);
    taInn.click();
    await flush();

    const dialog = document.getElementById('transfer-fellestur-dialog');
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).toContain('Aktiv fellestur');
    expect(dialog.textContent).toContain('Kopier fyrst fellesturen til privat liste frå Fellestur-sida.');
    expect(document.getElementById('arbeidsliste-status').textContent).toBe('');

    document.getElementById('transfer-fellestur-dialog-ok-btn').click();
    await flush();
    expect(document.getElementById('transfer-fellestur-dialog')).toBeNull();
  });

  it('viser eigen dialog ved aktiv fellestur når ein trykkjer Lagra privat kopi', async () => {
    fellesturAktivMock.mockReturnValue({ kode: 'TUR1' });
    initArbeidslisteOverforing({
      synligeFunn: () => [{ species: { taxonName: 'Gråmåse' }, count: 1 }],
      listeEndret: vi.fn(),
      varsle: vi.fn(),
      sendingPagar: () => false,
    });

    document.getElementById('arbeidsliste-overfor').click();
    await flush();

    const lagre = document.getElementById('arbeidsliste-lagre');
    expect(lagre.hidden).toBe(false);
    lagre.click();
    await flush();

    const dialog = document.getElementById('transfer-fellestur-dialog');
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).toContain('Aktiv fellestur');
    expect(dialog.textContent).toContain('Kopier fyrst fellesturen til privat liste frå Fellestur-sida.');
    expect(document.getElementById('arbeidsliste-status').textContent).toBe('');

    document.getElementById('transfer-fellestur-dialog-ok-btn').click();
    await flush();
    expect(document.getElementById('transfer-fellestur-dialog')).toBeNull();
  });

  it('viser eigen dialog ved aktiv fellestur når ein opnar lokal innhenta liste', async () => {
    fellesturAktivMock.mockReturnValue({ kode: 'TUR1' });
    const varsle = vi.fn();
    initArbeidslisteOverforing({
      synligeFunn: () => [],
      listeEndret: vi.fn(),
      varsle,
      sendingPagar: () => false,
    });

    document.getElementById('arbeidsliste-lokal').click();
    await flush();

    const dialog = document.getElementById('transfer-fellestur-dialog');
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).toContain('Aktiv fellestur');
    expect(varsle).not.toHaveBeenCalled();

    document.getElementById('transfer-fellestur-dialog-ok-btn').click();
    await flush();
    expect(document.getElementById('transfer-fellestur-dialog')).toBeNull();
  });
});
