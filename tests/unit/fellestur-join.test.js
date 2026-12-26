import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../public/js/storage.js', async () => {
  const actual = await vi.importActual('../../public/js/storage.js');
  return {
    ...actual,
    loadObservations: vi.fn(),
    saveObservations: vi.fn(),
    speciesDisplayName: vi.fn((s) => s?.nameNno || s?.nynorsk || s?.norwegianName || s?.taxonName || s || ''),
  };
});
vi.mock('../../public/js/visits.js', () => ({ resolveVisitIdForNewObservation: vi.fn() }));
const showConfirmDialogMock = vi.fn().mockResolvedValue(false);
vi.mock('../../public/js/ui.js', () => ({ showToast: vi.fn(), showConfirmDialog: showConfirmDialogMock }));
vi.mock('../../public/js/ao-observer-autocomplete.js', () => ({ attachAoObserverAutocomplete: vi.fn() }));

function tur(overrides = {}) {
  return {
    ok: true, kode: '00123', navn: '', medobservatorer: [], observasjoner: [],
    opprinnelse: 'kryss', eksternBekreftet: false, ...overrides,
  };
}

function svar(data, status = 200) {
  return { ok: status === 200, status, json: async () => data };
}

async function start(kode = '') {
  history.replaceState(null, '', `/fellestur.html${kode ? `?kode=${kode}` : ''}`);
  await import('../../public/js/fellestur.js');
  await vi.dynamicImportSettled();
}

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  localStorage.clear();
  document.body.innerHTML = '<div id="app"></div>';
  vi.stubGlobal('fetch', vi.fn());
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Fellestur – bli med via kode', () => {
  it('viser kun kodefelt og oppretter ingen liste over aktive turer', async () => {
    await start();
    document.getElementById('btn-bli-med').click();
    expect(document.getElementById('tur-kode')).not.toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('forteller at en lokal tur ble funnet og beholder ledende nuller', async () => {
    fetch.mockResolvedValue(svar(tur()));
    await start('00123');
    expect(document.getElementById('tur-kilde-status').textContent).toContain('Fann turen i Kryss');
    expect(JSON.parse(localStorage.getItem('aktivFellestur_v1')).kode).toBe('00123');
    expect(fetch).toHaveBeenCalledWith('/api/fellestur?kode=00123');
  });

  it('forteller at en ekstern tur er kjent fra mottatte hendelser', async () => {
    fetch.mockResolvedValue(svar(tur({ opprinnelse: 'ekstern', eksternBekreftet: true })));
    await start('00123');
    expect(document.getElementById('tur-kilde-status').textContent).toContain('Fann ein ekstern tur');
    expect(document.getElementById('btn-bli-med-likevel')).toBeNull();
  });

  it('advarer om begge forklaringene på ukjent kode før noe opprettes', async () => {
    fetch.mockResolvedValue(svar({}, 404));
    await start('00123');
    const varsel = document.querySelector('.tur-advarsel');
    expect(varsel.getAttribute('role')).toBe('alert');
    expect(varsel.textContent).toContain('utan at nokon funn er sende');
    expect(varsel.textContent).toContain('ikkje i bruk nokon stad');
    expect(varsel.textContent).toContain('Kontroller sjølv koden');
    expect(localStorage.getItem('aktivFellestur_v1')).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('kobler først til ubekreftet tur etter Bli med likevel', async () => {
    fetch.mockResolvedValueOnce(svar({}, 404))
      .mockResolvedValueOnce(svar(tur({ opprinnelse: 'ekstern' })));
    await start('00123');
    document.getElementById('btn-bli-med-likevel').click();
    await vi.waitFor(() => expect(document.getElementById('tur-kilde-status')).not.toBeNull());
    const [, request] = fetch.mock.calls[1];
    expect(JSON.parse(request.body)).toEqual({ kode: '00123', godtaUbekreftet: true });
    expect(document.getElementById('tur-kilde-status').textContent).toContain('Ekstern tur er ikkje stadfesta');
    expect(JSON.parse(localStorage.getItem('aktivFellestur_v1')).kode).toBe('00123');
  });

  it('advarer også neste deltaker når noen allerede har valgt en ubekreftet kode', async () => {
    fetch.mockResolvedValue(svar(tur({ opprinnelse: 'ekstern' })));
    await start('00123');
    expect(document.getElementById('btn-bli-med-likevel')).not.toBeNull();
    expect(localStorage.getItem('aktivFellestur_v1')).toBeNull();
  });

  it('sperrer bytte av kode mens påmeldingen venter på serveren', async () => {
    let fullfor;
    fetch.mockResolvedValueOnce(svar({}, 404))
      .mockImplementationOnce(() => new Promise((resolve) => { fullfor = resolve; }));
    await start('00123');
    document.getElementById('btn-bli-med-likevel').click();
    expect(document.getElementById('btn-tilbake').disabled).toBe(true);
    document.getElementById('btn-tilbake').click();
    expect(document.getElementById('tur-kode')).toBeNull();
    fullfor(svar(tur({ opprinnelse: 'ekstern' })));
    await vi.waitFor(() => expect(document.getElementById('tur-kilde-status')).not.toBeNull());
    expect(JSON.parse(localStorage.getItem('aktivFellestur_v1')).kode).toBe('00123');
  });

  it('lar en deltaker gjenåpne sin ubekreftede tur med fortsatt synlig advarsel', async () => {
    localStorage.setItem('aktivFellestur_v1', JSON.stringify({ kode: '00123', navn: '' }));
    fetch.mockResolvedValue(svar(tur({ opprinnelse: 'ekstern' })));
    await start('00123');
    expect(document.getElementById('tur-kilde-status').textContent).toContain('Ekstern tur er ikkje stadfesta');
    expect(document.getElementById('btn-bli-med-likevel')).toBeNull();
  });

  it('fjerner advarselen når en peer senere bekrefter turen', async () => {
    localStorage.setItem('aktivFellestur_v1', JSON.stringify({ kode: '00123', navn: '' }));
    fetch.mockResolvedValueOnce(svar(tur({ opprinnelse: 'ekstern' })))
      .mockResolvedValueOnce(svar(tur({ opprinnelse: 'ekstern', eksternBekreftet: true })));
    await start('00123');
    document.getElementById('btn-oppdater-na').click();
    await vi.waitFor(() => expect(document.getElementById('tur-kilde-status').textContent).toContain('Fann ein ekstern tur'));
    expect(document.querySelector('.tur-advarsel')).toBeNull();
  });

  it.each([500, 429])('tolker ikke HTTP %s som ukjent kode', async (status) => {
    fetch.mockResolvedValue(svar({}, status));
    await start('00123');
    expect(document.body.textContent).toContain('Kunne ikkje sjekka turkoden');
    expect(document.getElementById('btn-bli-med-likevel')).toBeNull();
    expect(localStorage.getItem('aktivFellestur_v1')).toBeNull();
  });

  it('tolker ikke nettverksfeil som ukjent kode', async () => {
    fetch.mockRejectedValue(new TypeError('Failed to fetch'));
    await start('00123');
    expect(document.getElementById('btn-prov-igjen')).not.toBeNull();
    expect(document.getElementById('btn-bli-med-likevel')).toBeNull();
  });

  it.each(['svar', 'feil'])('ignorerer gammelt retry-%s etter at brukeren har valgt Endre kode', async (type) => {
    let fullfor;
    let avvis;
    fetch.mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockImplementationOnce(() => new Promise((resolve, reject) => { fullfor = resolve; avvis = reject; }));
    await start('00123');
    document.getElementById('btn-prov-igjen').click();
    document.getElementById('btn-tilbake').click();
    if (type === 'svar') fullfor(svar(tur()));
    else avvis(new TypeError('Failed to fetch'));
    await vi.dynamicImportSettled();
    expect(document.getElementById('tur-kode')).not.toBeNull();
    expect(document.getElementById('tur-kilde-status')).toBeNull();
    expect(localStorage.getItem('aktivFellestur_v1')).toBeNull();
  });

  it('aktiverer ikke turen når påmeldingen feiler og lar brukeren prøve igjen', async () => {
    fetch.mockResolvedValueOnce(svar({}, 404)).mockResolvedValueOnce(svar({ error: 'Prøv igjen senere' }, 429));
    await start('00123');
    document.getElementById('btn-bli-med-likevel').click();
    await vi.waitFor(() => expect(document.getElementById('feil').hidden).toBe(false));
    expect(document.getElementById('feil').textContent).toBe('Prøv igjen senere');
    expect(document.getElementById('btn-bli-med-likevel').disabled).toBe(false);
    expect(document.getElementById('btn-tilbake').disabled).toBe(false);
    expect(localStorage.getItem('aktivFellestur_v1')).toBeNull();
  });

  it('krever fem siffer og sjekker ingen tur ved ugyldig kode', async () => {
    await start();
    document.getElementById('btn-bli-med').click();
    document.getElementById('tur-kode').value = '123ab';
    document.getElementById('btn-bli-med-send').click();
    expect(document.getElementById('feil').textContent).toBe('Koden skal vera 5 siffer.');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('lar brukeren endre kode uten å opprette eller aktivere turen', async () => {
    fetch.mockResolvedValue(svar({}, 404));
    await start('00123');
    document.getElementById('btn-tilbake').click();
    expect(document.getElementById('tur-kode')).not.toBeNull();
    expect(location.search).toBe('');
    expect(localStorage.getItem('aktivFellestur_v1')).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('viser nynorsk tekst og ryddig administrasjonsside i aktiv fellestur når nynorsk er valgt språk', async () => {
    localStorage.setItem('app_language_v1', 'nn');
    localStorage.setItem('ao_username', 'bruker@example.org');
    localStorage.setItem('ao_tokens', JSON.stringify({ loginToken: '1:tok', authCookie: 'cook' }));
    document.body.innerHTML = '<header class="ft-topbar"><h1>Fellestur</h1><div id="ft-topbar-status"></div></header><div id="app"></div><nav id="ft-bottom-bar"></nav>';
    fetch.mockResolvedValue(svar(tur()));
    await start('00123');
    expect(document.getElementById('tur-kilde-status').textContent).toContain('Fann turen i Kryss.');
    expect(document.getElementById('btn-kopier').textContent).toContain('Kopier delbar lenkje');
    expect(document.body.textContent).toContain('Medobservatørar');
    expect(document.body.textContent).toContain('Blir krediterte når turen blir send til AO');
    expect(document.getElementById('medobs-liste').textContent).toContain('Ingen lagt til enno');
    expect(document.body.textContent).toContain('Innlogga på AO som bruker@example.org');
    expect(document.body.textContent).toContain('Hent funna inn i di eiga liste før sending til AO.');
    expect(document.getElementById('btn-send-ao').textContent).toBe('Hent funn og avslutt for alle');
    expect(document.getElementById('btn-forlat').textContent).toBe('Forlat utan å henta funn');
    expect(document.getElementById('ft-nav-list').textContent).toBe('Fellestur-lista');
    expect(document.getElementById('ft-nav-register').textContent).toBe('Til registrering');
    expect(document.getElementById('ft-topbar-status').textContent).toContain('0 funn');
  });

  it('viser stadfestingsrute som forklarar at turen blir avslutta for alle deltakarar', async () => {
    showConfirmDialogMock.mockClear();
    localStorage.setItem('app_language_v1', 'nn');
    localStorage.setItem('ao_username', 'bruker@example.org');
    localStorage.setItem('ao_tokens', JSON.stringify({ loginToken: '1:tok', authCookie: 'cook' }));
    fetch.mockResolvedValue(svar(tur({
      observasjoner: [{ id: 1, species: 'Kjøttmeis', count: 2, created_ts: 1700000000 }],
    })));
    await start('00123');
    document.getElementById('btn-send-ao').click();
    await Promise.resolve();
    expect(showConfirmDialogMock).toHaveBeenCalledWith(expect.objectContaining({
      id: 'fellestur-fetch-dialog',
      title: 'Avslutta fellesturen?',
      message: 'Vil du henta alle 1 funna og avslutta fellesturen for alle deltakarar?',
      confirmText: 'Hent og avslutt',
    }));
    expect(localStorage.getItem('aktivFellestur_v1')).not.toBeNull();
  });

  it('legg detaljloggen samanslått på botnen, brukar felles obs-rad og set om aktivitet til nynorsk', async () => {
    localStorage.setItem('app_language_v1', 'nn');
    document.body.innerHTML = '<header class="ft-topbar"><h1>Fellestur</h1><div id="ft-topbar-status"></div></header><div id="app"></div><nav id="ft-bottom-bar"></nav>';
    const obsListe = [
      {
        id: 'obs-1',
        species: { taxonName: 'Spettmeis', nameNno: 'spettmeis' },
        count: 1,
        activity: 'Lokkelyd, øvrige lyder',
        placeName: 'Søre Ingebriktsbakkjen',
        registrert_av: 'Espen@ifix.no',
        created_ts: 1700000000,
      },
    ];
    fetch.mockResolvedValueOnce(svar(tur({ observasjoner: obsListe })))
      .mockResolvedValueOnce(svar({
        ok: true,
        observasjoner: [{ ...obsListe[0], count: 2 }],
      }));
    await start('00123');

    // Avsluttingskortet ligg før detaljloggen, og loggen er samanslått som standard.
    const seksjonar = Array.from(document.querySelectorAll('#app > section.kort'));
    expect(seksjonar[seksjonar.length - 2].classList.contains('ft-avslutt-kort')).toBe(true);
    expect(seksjonar[seksjonar.length - 1].classList.contains('ft-logg-kort')).toBe(true);

    const toggle = document.getElementById('btn-logg-toggle');
    const panel = document.getElementById('ft-logg-panel');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(panel.hidden).toBe(true);

    // Opna detaljloggen
    toggle.click();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(panel.hidden).toBe(false);

    // Same nynorsk aktivitetsomsetjing og felles stepper/rediger/slett-rad som Fellestur-fana
    const rad = document.querySelector('#obs-liste tr.obs-row');
    expect(rad).not.toBeNull();
    expect(rad.textContent).toContain('spettmeis');
    expect(rad.textContent).toContain('Lokkelyd, andre lydar');
    expect(rad.textContent).not.toContain('øvrige lyder');
    expect(rad.textContent).toContain('Søre Ingebriktsbakkjen');
    expect(rad.textContent).toContain('Espen@ifix.no');
    expect(rad.querySelector('.obs-step-minus')).not.toBeNull();
    expect(rad.querySelector('.obs-step-plus')).not.toBeNull();
    expect(rad.querySelector('.edit-obs-btn')).not.toBeNull();
    expect(rad.querySelector('.delete-obs-btn')).not.toBeNull();

    // Trykk + for å auka antal via /api/fellestur-sync
    rad.querySelector('.obs-step-plus').click();
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    const [url, req] = fetch.mock.calls[1];
    expect(url).toBe('/api/fellestur-sync');
    expect(JSON.parse(req.body).upserts[0].obs.count).toBe(2);

    // Opna redigeringsmodalen frå blyantknappen
    document.querySelector('#obs-liste .edit-obs-btn').click();
    const modal = document.getElementById('ft-edit-modal');
    expect(modal).not.toBeNull();
    expect(document.getElementById('ft-edit-activity').value).toBe('Lokkelyd, øvrige lyder');
    modal.remove();

    // Forlat turen tømer toppstatus og syner tydeleg «← Attende» i botnlinja
    showConfirmDialogMock.mockResolvedValueOnce(true);
    document.getElementById('btn-forlat').click();
    await vi.waitFor(() => expect(document.getElementById('btn-logg-toggle')).toBeNull());
    expect(document.getElementById('ft-topbar-status').textContent).toBe('');
    expect(document.getElementById('ft-nav-list')).toBeNull();
    expect(document.getElementById('ft-nav-register')).toBeNull();
    expect(document.getElementById('ft-nav-back')).not.toBeNull();
    expect(document.getElementById('ft-nav-back').textContent).toBe('← Attende');
  });
});
