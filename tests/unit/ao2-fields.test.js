import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  finnAo2FelterForObs,
  finnAo2FelterForLista,
  hentAo2FeltLabels,
  visAo2FeltInfoModal,
  kobleAo2HjelpeKnapper,
} from '../../public/js/ao2-fields.js';
import { setLanguage, t } from '../../public/js/i18n.js';
import { handleDirectSend, handleCopyAo3 } from '../../public/js/export-operations.js';
import { settAo2NedeLokalt } from '../../public/js/ao-status.js';

function lagGyldigObs(overstyring = {}) {
  return {
    species: { taxonName: 'Kjøttmeis', taxonId: 123 },
    placeName: 'Herdla',
    placeId: 54321,
    count: 2,
    timestamp: '2026-05-01T10:00:00',
    ...overstyring,
  };
}

describe('ao2-fields – deteksjon av AO2-spesifikke felt', () => {
  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = '';
    setLanguage('nn');
  });

  afterEach(() => {
    settAo2NedeLokalt(null);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('godtek vanleg AO3-observasjon med bilete, skjul til dato, prosjekt, medobservatørar og éin merknad', () => {
    const obs = lagGyldigObs({
      photo: 'data:image/jpeg;base64,/9j/4AAQ',
      hideUntil: '2026-09-01',
      project: { id: '12', name: 'Kystprosjekt' },
      coObservers: [{ name: 'Ola Nordmann', alias: 'Ola', ao3Id: 99 }],
      comment: 'Syngande i bjørk',
      uncertain: true,
    });
    expect(finnAo2FelterForObs(obs)).toEqual([]);

    const obsMedPrivatMerknad = lagGyldigObs({ privateComment: 'Privat notat' });
    expect(finnAo2FelterForObs(obsMedPrivatMerknad)).toEqual([]);
  });

  it('godtek fråværsfunn (notRefound / notFound) utan antal som gyldig i AO3', () => {
    expect(finnAo2FelterForObs(lagGyldigObs({ count: null, notRefound: true }))).toEqual([]);
    expect(finnAo2FelterForObs(lagGyldigObs({ count: undefined, notFound: true }))).toEqual([]);
  });

  it('godtek andrehandsopplysning som gyldig i AO3', () => {
    expect(finnAo2FelterForObs(lagGyldigObs({ secondhand: true }))).toEqual([]);
  });

  it('finn alle fem AO2-krav kvar for seg', () => {
    expect(finnAo2FelterForObs(lagGyldigObs({ interesting: true }))).toEqual(['interesting']);
    expect(finnAo2FelterForObs(lagGyldigObs({ notSpontaneous: true }))).toEqual(['notSpontaneous']);
    expect(finnAo2FelterForObs(lagGyldigObs({ count: null }))).toEqual(['unknownCount']);
    expect(finnAo2FelterForObs(lagGyldigObs({ count: 0 }))).toEqual(['unknownCount']);
    expect(finnAo2FelterForObs(lagGyldigObs({ comment: 'A', privateComment: 'B' }))).toEqual(['bothComments']);
    expect(finnAo2FelterForObs(lagGyldigObs({ placeId: null }))).toEqual(['missingPlaceId']);
    expect(finnAo2FelterForObs(lagGyldigObs({ placeId: 0 }))).toEqual(['missingPlaceId']);
  });

  it('godtek nyoppretta AO3-lokalitet (negativ placeId + newSiteInfo) utan å tvinga AO2', () => {
    const obsMedNyLok = lagGyldigObs({
      placeId: -1700000111,
      newSiteInfo: { siteName: 'Ny myr', latitude: 60.1, longitude: 5.2, accuracy: 25 },
    });
    expect(finnAo2FelterForObs(obsMedNyLok)).toEqual([]);
    expect(finnAo2FelterForLista([obsMedNyLok]).kreverAo2).toBe(false);
  });

  it('skil mellom manglarPlaceId og andre AO2-felt i listevurdering og omsetjing', () => {
    const berreSted = finnAo2FelterForLista([lagGyldigObs({ placeId: null })]);
    expect(berreSted.kreverAo2).toBe(true);
    expect(berreSted.harManglerPlaceId).toBe(true);
    expect(berreSted.harUstottetFelt).toBe(false);

    const medFelt = finnAo2FelterForLista([
      lagGyldigObs({ interesting: true, bothComments: false }),
      lagGyldigObs({ comment: 'Off', privateComment: 'Priv' }),
    ]);
    expect(medFelt.kreverAo2).toBe(true);
    expect(medFelt.harManglerPlaceId).toBe(false);
    expect(medFelt.harUstottetFelt).toBe(true);
    expect(medFelt.feltNokler).toEqual(['interesting', 'bothComments']);

    expect(hentAo2FeltLabels(medFelt.feltNokler)).toEqual([
      'Interessant',
      'Både offentleg og privat kommentar',
    ]);
    setLanguage('nb');
    expect(hentAo2FeltLabels(medFelt.feltNokler)).toEqual([
      'Interessant',
      'Både offentlig og privat kommentar',
    ]);
  });

  it('opnar og lukkar hjelpemodal utan å kryssa av checkbox inne i label', () => {
    document.body.innerHTML = `
      <label>
        <input type="checkbox" id="cb-int" />
        <span>Interessant kommentar</span>
        <button type="button" class="ao2-help-btn" data-ao2-help="interesting">?</button>
      </label>
    `;
    kobleAo2HjelpeKnapper();

    const cb = document.getElementById('cb-int');
    const helpBtn = document.querySelector('[data-ao2-help="interesting"]');
    helpBtn.click();

    expect(cb.checked).toBe(false);
    const modal = document.getElementById('ao2-help-modal');
    expect(modal).not.toBeNull();
    expect(modal.textContent).toContain('Interessant kommentar');

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(document.getElementById('ao2-help-modal')).toBeNull();

    visAo2FeltInfoModal('unknownCount');
    const modal2 = document.getElementById('ao2-help-modal');
    expect(modal2).not.toBeNull();
    modal2.querySelector('.ao2-help-modal-close').click();
    expect(document.getElementById('ao2-help-modal')).toBeNull();
  });

  it('viser direkte lenkje til AO2-innlogging i hjelpemodalen når brukaren berre er innlogga på AO3', () => {
    localStorage.setItem('ao_tokens', JSON.stringify({ ao3Cookies: { s: 'ok' }, ao3UserId: '77' }));
    settAo2NedeLokalt(false);

    visAo2FeltInfoModal('interesting');
    const modal = document.getElementById('ao2-help-modal');
    const lenkje = modal.querySelector('a.ao2-help-modal-status-link');
    expect(lenkje).not.toBeNull();
    expect(lenkje.getAttribute('href')).toBe('/profil.html?krever=ao2');
    expect(modal.textContent).toContain('AO3');
  });

  it('viser AO2-nedetidsmelding i hjelpemodalen når AO2 er nede', () => {
    settAo2NedeLokalt(true);

    visAo2FeltInfoModal('interesting');
    const modal = document.getElementById('ao2-help-modal');
    expect(modal.textContent).toContain('AO2');
    expect(modal.textContent).toContain('nede');
  });
});

describe('direkte innsending med AO3 som standard og AO2 ved AO2-felt', () => {
  let dom;
  let callbacks;

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('ao_username', 'observator@example.no');
    localStorage.setItem('ao_tokens', JSON.stringify({ loginToken: 't', authCookie: 'c', userId: '1' }));
    localStorage.setItem('ao_direct_auto_clear', '0');
    setLanguage('nn');
    document.body.innerHTML = `
      <button id="ao-direct-btn">Publiser</button>
      <div id="ao-direct-status"></div>
      <button id="copy-ao3-btn">Kopier &amp; opne AO3-import</button>
    `;
    dom = {
      aoDirectBtn: document.getElementById('ao-direct-btn'),
      aoDirectStatus: document.getElementById('ao-direct-status'),
      copyAo3Btn: document.getElementById('copy-ao3-btn'),
    };
    callbacks = {
      doRenderObservations: vi.fn(),
      saveState: vi.fn(),
    };
  });

  afterEach(() => {
    settAo2NedeLokalt(null);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('sender direkte via /api/ao-import-stream med lagra tokens utan å bruka ao_password', async () => {
    const fetchMock = vi.fn(async (url) => {
      if (url === '/api/ao-import-stream') {
        return new Response('data: {"phase":"done","success":true,"count":1}\n\n', { status: 200 });
      }
      if (url === '/api/log-export') return new Response('{}', { status: 200 });
      throw new Error(`Uventa kall til ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const obs = [
      lagGyldigObs({
        photo: 'data:image/jpeg;base64,abc',
        hideUntil: '2026-08-01',
        project: { id: '5', name: 'Atlas' },
        coObservers: [{ name: 'Kari', ao3Id: 77 }],
      }),
    ];

    await handleDirectSend(obs, dom, callbacks);

    expect(fetchMock).toHaveBeenCalledWith('/api/ao-import-stream', expect.objectContaining({ method: 'POST' }));
    expect(fetchMock).not.toHaveBeenCalledWith('/api/ao-login', expect.anything());
    expect(obs[0].sentTs).toBeTruthy();
  });

  it('rutar via /api/ao-import-stream når observasjonen brukar eit AO2-merkt felt', async () => {
    const fetchMock = vi.fn(async (url) => {
      if (url === '/api/ao-import-stream') {
        return new Response('data: {"phase":"done","success":true,"count":1}\n\n', { status: 200 });
      }
      if (url === '/api/log-export') return new Response('{}', { status: 200 });
      throw new Error(`Uventa kall til ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const obs = [lagGyldigObs({ interesting: true })];
    await handleDirectSend(obs, dom, callbacks);

    expect(fetchMock).not.toHaveBeenCalledWith('/api/ao3-import', expect.anything());
    expect(fetchMock).not.toHaveBeenCalledWith('/api/ao-login', expect.anything());
    expect(fetchMock).toHaveBeenCalledWith('/api/ao-import-stream', expect.anything());
    expect(obs[0].sentTs).toBeTruthy();
  });

  it('viser manuell AO3-reserve når AO2 er utilgjengeleg under import', async () => {
    const fetchMock = vi.fn(async (url) => {
      if (url === '/api/ao-import-stream') {
        return new Response(JSON.stringify({ success: false, code: 'ao2_unavailable_before_import', error: 'AO2 nede' }), { status: 503 });
      }
      throw new Error(`Uventa kall til ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const obs = [lagGyldigObs({ coObservers: [{ name: 'Ola Nordmann' }] })];
    await handleDirectSend(obs, dom, callbacks);

    expect(fetchMock).toHaveBeenCalledWith('/api/ao-import-stream', expect.anything());
    expect(dom.aoDirectStatus.textContent).toContain('AO2 er utilgjengeleg');
    expect(dom.aoDirectStatus.querySelector('button')?.textContent).toContain('Kopier og opne AO3');
  });

  it('varslar tydeleg om manglande AO2-felt dersom AO2 er nede for eit funn med AO2-merkte felt', async () => {
    const fetchMock = vi.fn(async (url) => {
      if (url === '/api/ao-import-stream') {
        return new Response(JSON.stringify({ success: false, code: 'ao2_unavailable_before_import', error: 'AO2 nede' }), { status: 503 });
      }
      throw new Error(`Uventa kall til ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const obs = [lagGyldigObs({ notSpontaneous: true, interesting: true })];
    await handleDirectSend(obs, dom, callbacks);

    expect(dom.aoDirectStatus.textContent).toContain('Interessant');
    expect(dom.aoDirectStatus.textContent).toContain('Ikkje spontan');
  });

  it('viser lenkje til AO2-innlogging når brukaren berre har AO3 og sender funn med AO2-felt', async () => {
    localStorage.setItem('ao_tokens', JSON.stringify({ ao3Cookies: { s: 'ok' }, ao3UserId: '77' }));
    settAo2NedeLokalt(false);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await handleDirectSend([lagGyldigObs({ interesting: true })], dom, callbacks);

    expect(fetchMock).not.toHaveBeenCalled();
    const lenkje = dom.aoDirectStatus.querySelector('a[href="/profil.html?krever=ao2"]');
    expect(lenkje).not.toBeNull();
    expect(dom.aoDirectStatus.textContent).toContain('Interessant');
  });

  it('opplyser at AO2 er nede når brukaren berre har AO3 og sender AO2-felt medan AO2 er nede', async () => {
    localStorage.setItem('ao_tokens', JSON.stringify({ ao3Cookies: { s: 'ok' }, ao3UserId: '77' }));
    settAo2NedeLokalt(true);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await handleDirectSend([lagGyldigObs({ interesting: true })], dom, callbacks);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(dom.aoDirectStatus.textContent).toContain('nede');
    expect(dom.aoDirectStatus.textContent).toContain('Interessant');
  });

  it('kopierer AO3-tilpassa CSV og opnar AO3-importsida når brukaren trykkjer «Kopier & opne AO3-import»', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const replaceMock = vi.fn();
    const openMock = vi.fn(() => ({
      opener: null,
      closed: false,
      location: { replace: replaceMock },
      close: vi.fn(),
    }));
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    vi.stubGlobal('open', openMock);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 200 })));

    const obs = [lagGyldigObs({ comment: 'Testmerknad' })];
    await handleCopyAo3(obs, dom);

    expect(writeText).toHaveBeenCalledOnce();
    const kopiert = writeText.mock.calls[0][0];
    expect(kopiert).toContain('Merknad (synlig for alle)');
    expect(kopiert).toContain('Testmerknad');
    expect(openMock).toHaveBeenCalledWith('about:blank', '_blank');
    expect(replaceMock).toHaveBeenCalledWith('https://mobil.artsobservasjoner.no/contribute/import');
    expect(t('index.copy_ao3_btn')).toBe('Kopier & opne AO3-import');
  });

  it('opplyser i AO2-nedetidsbanneret at vanlege funn kan sendast via AO3 og berre AO2-detaljar må venta', () => {
    setLanguage('nb');
    expect(t('ao_status.down_html')).toContain('AO2');
    expect(t('ao_status.down_html')).toContain('AO3');
    expect(t('ao_status.down_html')).not.toContain('må vente med å sende til AO til den er oppe igjen');

    setLanguage('nn');
    expect(t('ao_status.down_html')).toContain('AO2');
    expect(t('ao_status.down_html')).toContain('AO3');
    expect(t('ao_status.down_html')).not.toContain('må venta med å senda til AO til tenesta er oppe att');
  });
});
