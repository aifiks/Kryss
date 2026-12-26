import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  settAktivFellestur,
  forlatFellestur,
  erObsMedITur,
  settObsMedITur,
  rensEkskluderteForTur,
  hentEnkeltPrivatModus,
  settEnkeltPrivatModus,
} from '../../public/js/fellestur-client.js';
import {
  defaultCoObservers,
  lagrePrivatArbeidsliste,
  lesPrivatArbeidsliste,
  saveMedobs,
} from '../../public/js/storage.js';
import { renderObservations } from '../../public/js/observations.js';
import { commitObservation } from '../../public/js/observation-commit.js';
import { initFeltLayout } from '../../public/js/felt-layout.js';
import { handleDirectSend } from '../../public/js/export-operations.js';

function lagMiniDomForFeltLayout() {
  document.body.className = 'layout-tommel page-report';
  document.body.innerHTML = `
    <div class="shell shell-main">
      <div class="card">
        <div class="header-actions"></div>
        <div id="loc-pinned"></div>
        <fieldset class="section-main section-lokasjon">
          <input id="place-input" type="text" value="Grindavatnet" />
        </fieldset>
        <fieldset class="section-main section-observasjon">
          <input id="species-input" type="text" value="heipiplerke" />
          <input id="count-input" type="number" value="1" />
          <input id="count-unknown" type="checkbox" />
          <select id="activity-select"><option value="Stasjonær" selected>Stasjonær</option></select>
          <select id="age-select"><option value=""></option></select>
          <select id="gender-select"><option value=""></option></select>
        </fieldset>
        <div class="tablet-list-column">
          <fieldset class="section-main section-liste">
            <div id="obs-list-toolbar"></div>
            <div id="obs-list"></div>
          </fieldset>
          <fieldset class="section-main section-handlinger"></fieldset>
          <div><button id="clear-btn" type="button">Tøm</button></div>
        </div>
      </div>
    </div>
  `;
}

beforeEach(() => {
  localStorage.clear();
  forlatFellestur();
  localStorage.setItem('app_language_v1', 'nn');
  if (!window.matchMedia) {
    window.matchMedia = vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
  }
});

describe('Fellestur-liste: avkryssing per deltakar', () => {
  it('reknar alle observasjonar som inkluderte som standard og lagrar avhaking per tur', () => {
    expect(erObsMedITur('12345', 'obs-1')).toBe(true);
    settObsMedITur('12345', 'obs-1', false);
    expect(erObsMedITur('12345', 'obs-1')).toBe(false);
    expect(erObsMedITur('12345', 'obs-2')).toBe(true);
    expect(erObsMedITur('99999', 'obs-1')).toBe(true);

    settObsMedITur('12345', 'obs-1', true);
    expect(erObsMedITur('12345', 'obs-1')).toBe(true);

    settObsMedITur('12345', 'obs-3', false);
    rensEkskluderteForTur('12345');
    expect(erObsMedITur('12345', 'obs-3')).toBe(true);
  });

  it('viser avkryssingsboks i renderObservations og oppdaterer .is-excluded', () => {
    const el = document.createElement('div');
    const obs = [{
      obsId: 'obs-1',
      species: { taxonName: 'Anthus pratensis', norwegianName: 'heipiplerke' },
      count: 3,
      activity: 'Stasjonær',
      placeName: 'Grindavatnet',
      timestamp: '2026-12-23T20:15:00.000Z',
    }];
    const onToggle = vi.fn();
    renderObservations(obs, el, {}, vi.fn(), {
      showIncludeCheckbox: true,
      isIncluded: () => true,
      onToggleInclude: onToggle,
    });

    const checkbox = el.querySelector('.obs-include-checkbox');
    expect(checkbox).not.toBeNull();
    expect(checkbox.checked).toBe(true);

    checkbox.checked = false;
    checkbox.dispatchEvent(new Event('change'));
    expect(onToggle).toHaveBeenCalledWith(obs[0], false);
    expect(el.querySelector('tr.is-excluded')).not.toBeNull();
  });
});

describe('Fellestur: ein-gongs eige funn til Lista di', () => {
  it('kan slåast på, avbrytast og blir nullstilt når ein forlèt fellesturen', () => {
    settAktivFellestur({ kode: '12345', navn: 'Testtur' });
    expect(hentEnkeltPrivatModus()).toBe(false);

    settEnkeltPrivatModus(true);
    expect(hentEnkeltPrivatModus()).toBe(true);

    settEnkeltPrivatModus(false);
    expect(hentEnkeltPrivatModus()).toBe(false);

    settEnkeltPrivatModus(true);
    forlatFellestur();
    expect(hentEnkeltPrivatModus()).toBe(false);
  });

  it('krediterer ikkje fellestur-medobservatørar når inkluderFellestur er false', () => {
    saveMedobs([{ name: 'Eige Medobs', active: true }]);
    settAktivFellestur({ kode: '12345', navn: 'Testtur' });
    localStorage.setItem('fellesturMirror_v1', JSON.stringify({
      kode: '12345',
      observasjoner: [],
      bekreftet: [],
      medobservatorer: ['Tur Deltakar'],
    }));

    expect(defaultCoObservers({ inkluderFellestur: true })).toContain('Tur Deltakar');
    const soloCoObs = defaultCoObservers({ inkluderFellestur: false });
    expect(soloCoObs).toContain('Eige Medobs');
    expect(soloCoObs).not.toContain('Tur Deltakar');
  });

  it('lagrar berre eitt funn i privat liste utan å leggja det i fellesturen, og går tilbake til fellestur etterpå', () => {
    settAktivFellestur({ kode: '12345', navn: 'Testtur' });
    localStorage.setItem('fellesturMirror_v1', JSON.stringify({
      kode: '12345',
      observasjoner: [],
      bekreftet: [],
      medobservatorer: ['Tur Deltakar'],
    }));
    settEnkeltPrivatModus(true);

    const dom = {
      input: Object.assign(document.createElement('input'), { value: 'ringdue' }),
      placeInput: Object.assign(document.createElement('input'), { value: 'Svortlandsmarkjo' }),
      countInput: Object.assign(document.createElement('input'), { value: '2' }),
      countUnknownCheckbox: Object.assign(document.createElement('input'), { type: 'checkbox', checked: false }),
      activitySelect: document.createElement('select'),
      ageSelect: document.createElement('select'),
      genderSelect: document.createElement('select'),
    };
    const opt = document.createElement('option');
    opt.value = 'Stasjonær';
    opt.text = 'Stasjonær';
    opt.dataset.canonicalLabel = 'Stasjonær';
    dom.activitySelect.appendChild(opt);
    dom.activitySelect.selectedIndex = 0;

    const state = {
      observations: [],
      selectedSpecies: { taxonName: 'Columba palumbus', norwegianName: 'ringdue', speciesGroupId: '8' },
      selectedSpeciesGroup: '8',
      currentPlaceId: 123,
      currentPosition: null,
      currentResults: [],
      activeIndex: -1,
    };
    const saveState = vi.fn(() => true);
    const callbacks = {
      saveState,
      doRenderObservations: vi.fn(),
      renderResults: vi.fn(),
      updateSectionStates: vi.fn(),
      hentListeKontekst: () => 'fellestur:12345',
      sendingPagar: () => false,
    };

    commitObservation(state, dom, callbacks);

    // Funnet havna berre i privat liste, ikkje i state.observations/fellesturen
    expect(state.observations).toHaveLength(0);
    expect(saveState).not.toHaveBeenCalled();
    const privat = lesPrivatArbeidsliste();
    expect(privat).toHaveLength(1);
    expect(privat[0].species.norwegianName).toBe('ringdue');
    expect(privat[0].coObservers).not.toContain('Tur Deltakar');
    // Ein-gongs modus er no avslått att
    expect(hentEnkeltPrivatModus()).toBe(false);

    // Neste funn utan å trykkja knappen på nytt går rett til fellesturen
    state.selectedSpecies = { taxonName: 'Turdus merula', norwegianName: 'svarttrost', speciesGroupId: '8' };
    dom.countInput.value = '1';
    dom.activitySelect.disabled = false;
    dom.activitySelect.selectedIndex = 0;
    commitObservation(state, dom, callbacks);

    expect(state.observations).toHaveLength(1);
    expect(state.observations[0].species.norwegianName).toBe('svarttrost');
    expect(saveState).toHaveBeenCalledTimes(1);
    expect(lesPrivatArbeidsliste()).toHaveLength(1);
  });
});

describe('Liste/Send-arket: to faner og standardopning til Fellestur', () => {
  it('viser to faner og opnar Fellestur som standard kvar ny gong under fellestur', () => {
    lagMiniDomForFeltLayout();
    settAktivFellestur({ kode: '12345', navn: 'Testtur' });
    lagrePrivatArbeidsliste([{
      obsId: 'priv-1',
      species: { taxonName: 'Columba palumbus', nameNno: 'ringdue', nameNob: 'ringdue', norwegianName: 'ringdue' },
      count: 1,
      activity: 'Stasjonær',
      placeName: 'Heime',
      timestamp: '2026-12-23T20:00:00.000Z',
    }]);

    const appState = {
      observations: [
        {
          obsId: 'ft-1',
          species: { taxonName: 'Anthus pratensis', nameNno: 'heipiplerke', nameNob: 'heipiplerke', norwegianName: 'heipiplerke' },
          count: 3,
          activity: 'Stasjonær',
          placeName: 'Grindavatnet',
          timestamp: '2026-12-23T20:15:00.000Z',
        },
        {
          obsId: 'ft-2',
          species: { taxonName: 'Anthus pratensis', nameNno: 'heipiplerke', nameNob: 'heipiplerke', norwegianName: 'heipiplerke' },
          count: 1,
          activity: 'Overflyvende',
          placeName: 'Svortlandsmarkjo',
          timestamp: '2026-12-23T20:18:00.000Z',
        },
        {
          obsId: 'ft-3',
          species: { taxonName: 'Columba palumbus', nameNno: 'ringdue', nameNob: 'ringdue', norwegianName: 'ringdue' },
          count: 2,
          activity: 'Stasjonær',
          placeName: 'Svortlandsmarkjo',
          timestamp: '2026-12-23T20:20:00.000Z',
        },
      ],
      selectedSpeciesGroup: '8',
    };
    const dom = {
      input: document.getElementById('species-input'),
      placeInput: document.getElementById('place-input'),
      countInput: document.getElementById('count-input'),
      countUnknownCheckbox: document.getElementById('count-unknown'),
      activitySelect: document.getElementById('activity-select'),
      ageSelect: document.getElementById('age-select'),
      genderSelect: document.getElementById('gender-select'),
    };

    const feltApi = initFeltLayout(appState, dom, { saveState: () => true });
    feltApi.openListSheet({ forceOpen: true });

    const privatTab = document.querySelector('[data-list-tab="privat"]');
    const ftTab = document.querySelector('[data-list-tab="fellestur"]');
    expect(privatTab).not.toBeNull();
    expect(ftTab).not.toBeNull();
    expect(ftTab.getAttribute('aria-selected')).toBe('true');
    expect(document.getElementById('felt-sheet-title').textContent).toBe('Fellestur-liste (3)');
    expect(document.querySelector('#felt-fellestur-obs-list .obs-include-checkbox')).not.toBeNull();
    expect(document.getElementById('felt-sheet-solo-btn')).not.toBeNull();

    // Byt til Lista di-fana
    privatTab.click();
    expect(privatTab.getAttribute('aria-selected')).toBe('true');
    expect(document.getElementById('felt-sheet-title').textContent).toBe('Lista di (1)');
    expect(document.getElementById('felt-privat-obs-list').textContent).toContain('ringdue');

    // Lat att og opne på nytt — skal opna Fellestur som standard att!
    feltApi.closeSheet();
    feltApi.openListSheet({ forceOpen: true });
    expect(ftTab.getAttribute('aria-selected')).toBe('true');
    expect(document.getElementById('felt-sheet-title').textContent).toBe('Fellestur-liste (3)');

    // Botnmeny-knappen Fellestur skal vera opplyst med unikt artstal (2 artar av 3 obs), og slåst av når ein forlèt turen.
    const fellesturNav = document.querySelector('[data-felt-nav="fellestur"]');
    const fellesturBadge = document.getElementById('felt-nav-fellestur-badge');
    expect(fellesturNav.classList.contains('is-fellestur-active')).toBe(true);
    expect(fellesturBadge.hidden).toBe(false);
    expect(fellesturBadge.textContent).toBe('2');
    forlatFellestur();
    expect(fellesturNav.classList.contains('is-fellestur-active')).toBe(false);
    expect(fellesturBadge.hidden).toBe(true);
  });

  it('fjernar det blå FT-merket frå index.html, pulserer Fellestur-knappen og har feltApi i modulscope', () => {
    const root = process.cwd();
    const indexHtml = fs.readFileSync(path.join(root, 'public/index.html'), 'utf-8');
    const feltCss = fs.readFileSync(path.join(root, 'public/css/8-felt-layout.css'), 'utf-8');
    const mainJs = fs.readFileSync(path.join(root, 'public/js/main.js'), 'utf-8');

    expect(indexHtml).not.toContain('id="fellestur-mini-btn"');
    expect(indexHtml).not.toContain('class="fellestur-mini-badge"');

    expect(feltCss).toMatch(/\.felt-nav-tab-fellestur\.is-fellestur-active\s+\.felt-nav-icon\s*\{[^}]*animation:\s*fellestur-nav-pulse/s);
    expect(feltCss).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*?\.felt-nav-tab-fellestur\.is-fellestur-active\s+\.felt-nav-icon/);

    // feltApi må vera deklarert på modulnivå slik at solo-knappen i banneret ikkje kastar ReferenceError.
    expect(mainJs).toMatch(/^let feltApi = null;/m);
    expect(mainJs).not.toMatch(/^\s*const feltApi = initFeltLayout\(/m);

    // «Gå til lista» etter fellestur skal opna Liste / Send-arket direkte.
    const fellesturJs = fs.readFileSync(path.join(root, 'public/js/fellestur.js'), 'utf-8');
    expect(fellesturJs).toContain("location.href = '/?open=list';");
    expect(mainJs).toContain("urlParams.get('open') === 'list'");
    expect(mainJs).toContain('feltApi?.openListSheet?.({ forceOpen: true });');

    // Aktiv fellestur-status skal synkast att ved bfcache (pageshow), fanebyte og storage-hendingar.
    const feltLayoutJs = fs.readFileSync(path.join(root, 'public/js/felt-layout.js'), 'utf-8');
    expect(mainJs).toMatch(/window\.addEventListener\('pageshow',[\s\S]*?updateFellesturBanner\(\);/);
    expect(mainJs).toContain("e.key === 'aktivFellestur_v1'");
    expect(feltLayoutJs).toMatch(/window\.addEventListener\('pageshow',[\s\S]*?syncNavAndLabels\(\);/);
    expect(feltLayoutJs).toContain("e.key === 'aktivFellestur_v1'");
  });

  it('viser overstreking og medobservatør-merknad i eiga liste når excludeReporter er sett', () => {
    const el = document.createElement('div');
    const obs = [
      {
        species: { taxonName: 'Blåmeis', nameNno: 'blåmeis', norwegianName: 'blåmeis' },
        count: 1,
        activity: 'Stasjonær',
        placeName: 'Grindavatnet',
        timestamp: '2026-12-23T10:00:00.000Z',
        coObservers: ['Gunnar Nordmann'],
        excludeReporter: true,
      },
      {
        species: { taxonName: 'Kråke', nameNno: 'kråke', norwegianName: 'kråke' },
        count: 2,
        activity: 'Stasjonær',
        placeName: 'Grindavatnet',
        timestamp: '2026-12-23T10:05:00.000Z',
        coObservers: ['Gunnar Nordmann'],
      },
      {
        species: { taxonName: 'Dompap', nameNno: 'dompap', norwegianName: 'dompap' },
        count: 1,
        activity: 'Stasjonær',
        placeName: 'Grindavatnet',
        timestamp: '2026-12-23T10:06:00.000Z',
        coObservers: [],
        excludeReporter: true,
      },
    ];

    renderObservations(obs, el, {}, vi.fn());
    const rader = el.querySelectorAll('tr.is-reporter-excluded');
    expect(rader).toHaveLength(2);
    expect(rader[0].textContent).toContain('Utan deg · Gunnar Nordmann');
    expect(rader[1].querySelector('.obs-subline-reporter-excluded.is-missing-coobs')).not.toBeNull();
    expect(rader[1].textContent).toContain('Utan deg · manglar medobservatør');
  });

  it('importerer alle fellestur-funn med excludeReporter i staden for å filtrera dei bort', () => {
    const root = process.cwd();
    const fellesturJs = fs.readFileSync(path.join(root, 'public/js/fellestur.js'), 'utf-8');
    const mainJs = fs.readFileSync(path.join(root, 'public/js/main.js'), 'utf-8');

    expect(fellesturJs).not.toContain('.filter((o) => erObsMedITur(');
    expect(fellesturJs).toContain('if (!erMed) nyObs.excludeReporter = true;');
    expect(mainJs).not.toContain('lastSpeil().filter((o) => erObsMedITur(');
    expect(mainJs).toContain('ny.excludeReporter = true;');
  });

  it('krev medobservatør og AO3 (aldri stille AO2-fallback) ved sending av funn med excludeReporter', async () => {
    const dom = {
      aoDirectBtn: document.createElement('button'),
      aoDirectStatus: document.createElement('div'),
    };
    const callbacks = {
      doRenderObservations: vi.fn(),
      saveState: vi.fn(),
    };
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    try {
      localStorage.setItem('ao_username', 'test@example.org');
      localStorage.setItem('ao_tokens', JSON.stringify({
        loginToken: 'ao2-tok',
        authCookie: 'ao2-cookie',
      }));

      // 1. Manglar medobservatør → stoppar før nettverkskall
      const utanMedobs = [{
        species: { taxonId: 4370, taxonName: 'Blåmeis', nameNno: 'blåmeis' },
        count: 1,
        activity: 'Stasjonær',
        placeName: 'Grindavatnet',
        placeId: 349566,
        timestamp: '2026-12-23T10:00:00.000Z',
        coObservers: [],
        excludeReporter: true,
      }];
      await handleDirectSend(utanMedobs, dom, callbacks);
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(dom.aoDirectStatus.textContent).toContain('manglar medobservatør');

      // 2. Har medobservatør, men berre AO2-innlogging → stoppar og viser AO3-lenkje
      const medGunnar = [{
        ...utanMedobs[0],
        coObservers: ['Gunnar Nordmann'],
      }];
      await handleDirectSend(medGunnar, dom, callbacks);
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(dom.aoDirectStatus.querySelector('a[href="/profil.html?krever=ao3"]')).not.toBeNull();

      // 3. Med AO3-innlogging → sender direkte til /api/ao3-import med excludeReporter intakt
      localStorage.setItem('ao_tokens', JSON.stringify({
        ao3Cookies: { s: 'ok' },
        ao3UserId: 17,
      }));
      fetchSpy.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, published: true, count: 2, via: 'ao3' }),
      });
      fetchSpy.mockResolvedValueOnce({ ok: true, json: async () => ({}) });

      const beggeFunn = [
        { ...medGunnar[0] },
        {
          species: { taxonId: 4371, taxonName: 'Kråke', nameNno: 'kråke' },
          count: 2,
          activity: 'Stasjonær',
          placeName: 'Grindavatnet',
          placeId: 349566,
          timestamp: '2026-12-23T10:05:00.000Z',
          coObservers: ['Gunnar Nordmann'],
        },
      ];
      await handleDirectSend(beggeFunn, dom, callbacks);
      expect(fetchSpy).toHaveBeenCalledWith(
        '/api/ao3-import',
        expect.objectContaining({ method: 'POST' }),
      );
      const sendtBody = JSON.parse(fetchSpy.mock.calls[0][1].body);
      expect(sendtBody.observations).toHaveLength(2);
      expect(sendtBody.observations[0].excludeReporter).toBe(true);
      expect(sendtBody.observations[1].excludeReporter).toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('brukar same nynorsk aktivitetsomsetjing i Fellestur-fana og Fellestur-sida, og speglar båe ved data-hand="left"', async () => {
    localStorage.setItem('app_language_v1', 'nn');
    const { buildObservationRow } = await import('../../public/js/obs-rad.js');

    const obs = {
      id: 'obs-lyd',
      species: { taxonName: 'Spettmeis', nameNno: 'spettmeis', norwegianName: 'spettmeis' },
      count: 1,
      activity: 'Lokkelyd, øvrige lyder',
      placeName: 'Søre Ingebriktsbakkjen',
      timestamp: '2026-12-23T00:56:00.000Z',
    };

    const faneWrap = document.createElement('div');
    renderObservations([obs], faneWrap, {}, vi.fn());
    const detaljRad = buildObservationRow(obs, {
      showDetailMeta: true,
      detailPlaceName: obs.placeName,
      detailTimeText: '00:56',
      detailReporter: 'Espen@ifix.no',
      onEdit: vi.fn(),
      onDelete: vi.fn(),
    });

    expect(faneWrap.textContent).toContain('Lokkelyd, andre lydar');
    expect(faneWrap.textContent).not.toContain('øvrige lyder');
    expect(detaljRad.textContent).toContain('Lokkelyd, andre lydar');
    expect(detaljRad.textContent).not.toContain('øvrige lyder');

    // Kontroller at H/V-speglinga gjeld både Liste/Send (.felt-sheet.is-list) og Fellestur-sida,
    // og at Fellestur-sida ikkje har ← Attende i toppbar eller flytande botnpille.
    const root = process.cwd();
    const feltCss = fs.readFileSync(path.join(root, 'public/css/8-felt-layout.css'), 'utf-8');
    const fellesturHtml = fs.readFileSync(path.join(root, 'public/fellestur.html'), 'utf-8');
    const themeJs = fs.readFileSync(path.join(root, 'public/js/theme.js'), 'utf-8');

    expect(feltCss).toContain('body.layout-tommel.page-report[data-hand="left"] .felt-sheet.is-list table.obs-table tr:not(.obs-group-row)');
    expect(feltCss).toContain('body.layout-tommel.page-report[data-hand="left"] .felt-sheet.is-list .felt-fellestur-toolbar');
    expect(fellesturHtml).toContain('data-no-side-nav="true"');
    expect(fellesturHtml).not.toContain('class="back-link"');
    expect(fellesturHtml).toContain('body.page-fellestur[data-hand="left"] .ft-bottom-bar-inner');
    expect(fellesturHtml).toContain('body.page-fellestur[data-hand="left"] .ft-logg-table tr:not(.obs-group-row)');
    expect(fellesturHtml).toContain('width: auto !important;');
    expect(themeJs).toContain("b.dataset.noSideNav === 'true'");
    expect(themeJs).toContain('syncHandFromStorage');

    // Både Fellestur-fana og Lista di under aktiv fellestur skal gå via callbacks.showObservationsOnMap
    // (aldri hoppa direkte til /map.html?mode=funn utan å lagra mapData.observationPoints).
    const feltLayoutJs = fs.readFileSync(path.join(root, 'public/js/felt-layout.js'), 'utf-8');
    const mainJs = fs.readFileSync(path.join(root, 'public/js/main.js'), 'utf-8');
    const arterJs = fs.readFileSync(path.join(root, 'public/js/arter.js'), 'utf-8');
    expect(feltLayoutJs).toContain('felt-fellestur-show-map-btn');
    expect(feltLayoutJs).toContain('felt-privat-show-map-btn');
    expect(feltLayoutJs).toContain('byggListeHandlingsrad');
    expect(feltLayoutJs).not.toContain('felt-privat-toolbar');
    expect(feltCss).toContain('.felt-fellestur-toolbar .obs-map-all-btn[hidden]');
    expect(feltLayoutJs).not.toContain("window.location.href = '/map.html?mode=funn'");
    expect(feltLayoutJs).toContain("byggReturTilListeUrl('fellestur')");
    expect(feltLayoutJs).toContain("byggReturTilListeUrl('privat')");
    expect(mainJs).toContain('showObservationsOnMap: (obsList, options) => handleShowAllOnMap(obsList, options)');
    expect(arterJs).toContain('showObservationsOnMap: (obsList, options) => handleShowAllOnMap(obsList, options)');
    expect(mainJs).toContain('samleKjenteLokaliteterForFunnKart');
    expect(arterJs).toContain('samleKjenteLokaliteterForFunnKart');
  });
});
