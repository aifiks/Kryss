import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  NYTTAAR_COMPETITION_START,
  NYTTAAR_COMPETITION_END,
  NYTTAAR_WINDOW_START,
  NYTTAAR_WINDOW_END,
  NYTTAAR_MODE_KEY,
  NYTTAAR_PROMPT_ANSWERED_KEY,
  NYTTAAR_REGION_ONBOARDED_KEY,
  NYTTAAR_TEST_DATE_KEY,
  isWithinNyttaarWindow,
  isNyttaarModeActive,
  shouldShowNyttaarPrompt,
  setNyttaarModeEnabled,
  getSelectedRegion,
  setSelectedRegion,
  resetNyttaarPromptForTesting,
} from '../../public/js/nyttaar-mode.js';
import {
  NYTTAAR_EXTERNAL_URL,
  NYTTAAR_INTEGRATED_URL,
  getNyttaarExternalUrl,
  getNyttaarPageUrl,
  openNyttaarOverlay,
  closeNyttaarOverlay,
  isNyttaarOverlayOpen,
  showNyttaarActivationPrompt,
  isUserTyping,
  isIndeterminateSpecies,
  updateNyttaarUI,
  setStatusDataForTests,
  evaluateSpeciesEventType,
  updateSpeciesAlert,
  onObservationCommitted,
  onObservationDeleted,
  processPolledLatestEvents,
  initNyttaar,
  resetNyttaarInitForTests,
  resetPollEventsForTests,
} from '../../public/js/nyttaar.js';
import * as effectsModule from '../../public/js/nyttaar-effects.js';
import {
  showPushCelebrationTicker,
  dismissPushCelebrationTicker,
  formatPushEventSpeciesName,
  resetCelebratedKeysForTests,
} from '../../public/js/nyttaar-effects.js';
import {
  NYTTAAR_PUSH_SW_URL,
  NYTTAAR_PUSH_SW_SCOPE,
  registerNyttaarPush,
  unregisterNyttaarPush,
  celebratePushedSpecies,
  resetPushListenersForTests,
} from '../../public/js/nyttaar-push.js';
import { t, setLanguage } from '../../public/js/i18n.js';

describe('Nyttårskryss-modus (NX) i Kryss', () => {
  let container;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    resetCelebratedKeysForTests();
    resetNyttaarInitForTests();
    resetPollEventsForTests();
    resetPushListenersForTests();
    closeNyttaarOverlay({ fromPopstate: true });
    document.body.innerHTML = '';
    document.body.className = 'theme-light';
    container = document.createElement('div');
    document.body.appendChild(container);
    setLanguage('nn');
  });

  afterEach(() => {
    closeNyttaarOverlay({ fromPopstate: true });
    vi.restoreAllMocks();
  });

  describe('1. Tidsstyring (30.12.2026–03.01.2027), dvale, innstilling og fyrstegongs-popup', () => {
    it('avgrensar konkurransen til 31.12.2026–02.01.2027 og visingsperioden til 30.12.2026–03.01.2027', () => {
      expect(NYTTAAR_COMPETITION_START).toBe('2026-12-31');
      expect(NYTTAAR_COMPETITION_END).toBe('2027-01-02');
      expect(NYTTAAR_WINDOW_START).toBe('2026-12-30');
      expect(NYTTAAR_WINDOW_END).toBe('2027-01-03');
      expect(NYTTAAR_EXTERNAL_URL).toBe('https://nx.ifix.no');
      expect(isWithinNyttaarWindow('2026-12-29')).toBe(false);
      expect(isWithinNyttaarWindow('2026-12-30')).toBe(true);
      expect(isWithinNyttaarWindow('2026-12-31')).toBe(true);
      expect(isWithinNyttaarWindow('2027-01-01')).toBe(true);
      expect(isWithinNyttaarWindow('2027-01-02')).toBe(true);
      expect(isWithinNyttaarWindow('2027-01-03')).toBe(true);
      expect(isWithinNyttaarWindow('2027-01-04')).toBe(false);
    });

    it('er i dvale før 30.12.2026 og etter 03.01.2027 uavhengig av lagra innstilling', () => {
      expect(isNyttaarModeActive('2026-12-29')).toBe(false);
      expect(isNyttaarModeActive('2027-01-04')).toBe(false);
      expect(shouldShowNyttaarPrompt('2026-12-29')).toBe(false);
      expect(shouldShowNyttaarPrompt('2027-01-04')).toBe(false);

      // Aktivering i perioden er aktiv t.o.m. 03.01.2027, men går automatisk i dvale 04.01.2027
      setNyttaarModeEnabled(true, { source: 'prompt', now: '2026-12-31' });
      expect(localStorage.getItem(NYTTAAR_MODE_KEY)).toBe('season');
      expect(isNyttaarModeActive('2026-12-30')).toBe(true);
      expect(isNyttaarModeActive('2026-12-31')).toBe(true);
      expect(isNyttaarModeActive('2027-01-03')).toBe(true);
      expect(isNyttaarModeActive('2027-01-04')).toBe(false);

      // Sjølv om eldre localStorage har manual_on, er alt i dvale utanfor 30.12.2026–03.01.2027
      localStorage.setItem(NYTTAAR_MODE_KEY, 'manual_on');
      expect(isNyttaarModeActive('2026-11-15')).toBe(false);
      expect(isNyttaarModeActive('2027-01-04')).toBe(false);
      expect(isNyttaarModeActive('2027-01-03')).toBe(true);

      // Skru av i perioden verkar med éin gong
      setNyttaarModeEnabled(false, { source: 'settings', now: '2026-12-31' });
      expect(isNyttaarModeActive('2026-12-31')).toBe(false);

      // Innstillingar skjuler Nyttårskryss-lenkje og seksjon som standard (utanfor perioden)
      const settingsHtml = fs.readFileSync(path.resolve(__dirname, '../../public/settings.html'), 'utf-8');
      expect(settingsHtml).toContain('id="settings-nav-nyttaar"');
      expect(settingsHtml).toMatch(/id="settings-nav-nyttaar"[^>]*\bhidden\b/);
      expect(settingsHtml).toMatch(/id="sec-nyttaar"[^>]*\bhidden\b/);
      expect(settingsHtml).not.toContain('nx-test.ifix.no');
    });

    it('viser fyrstegongs-popup éin gong i perioden med konkurransedatoar og nx.ifix.no, set mørkt tema ved aksept og lagrar val', () => {
      expect(shouldShowNyttaarPrompt('2026-12-31')).toBe(true);
      expect(document.body.classList.contains('theme-light')).toBe(true);

      const modal = showNyttaarActivationPrompt({ now: '2026-12-31' });
      expect(modal).toBeTruthy();
      expect(modal.textContent).toContain('31.12.2026');
      expect(modal.textContent).toContain('02.01.2027');
      expect(modal.textContent).toContain('nx.ifix.no');
      expect(modal.textContent).not.toContain('nx-test.ifix.no');

      const regionSel = modal.querySelector('#nyttaar-prompt-region-select');
      regionSel.value = 'Nordhordland';

      modal.querySelector('#nyttaar-prompt-accept').click();

      expect(document.getElementById('nyttaar-prompt-backdrop')).toBeNull();
      expect(localStorage.getItem(NYTTAAR_PROMPT_ANSWERED_KEY)).toBe('accepted');
      expect(localStorage.getItem('ao_theme')).toBe('dark');
      expect(document.body.classList.contains('theme-light')).toBe(false);
      expect(document.body.classList.contains('nyttaar-mode-active')).toBe(true);
      expect(getSelectedRegion()).toBe('Nordhordland');
      expect(localStorage.getItem(NYTTAAR_REGION_ONBOARDED_KEY)).toBe('1');
      expect(shouldShowNyttaarPrompt('2026-12-31')).toBe(false);
    });

    it('lagrar avslag i fyrstegongs-popup slik at popup ikkje kjem att og appen held seg uendra', () => {
      const modal = showNyttaarActivationPrompt({ now: '2026-12-31' });
      modal.querySelector('#nyttaar-prompt-decline').click();

      expect(localStorage.getItem(NYTTAAR_PROMPT_ANSWERED_KEY)).toBe('declined');
      expect(isNyttaarModeActive('2026-12-31')).toBe(false);
      expect(document.body.classList.contains('theme-light')).toBe(true);
      expect(shouldShowNyttaarPrompt('2026-12-31')).toBe(false);
    });

    it('ventar med Nyttårskryss-popupen til etter fyrstegongsomvisinga', async () => {
      document.body.classList.add('page-report');
      localStorage.setItem(NYTTAAR_TEST_DATE_KEY, '2026-12-31');

      await initNyttaar();
      expect(document.getElementById('nyttaar-prompt-backdrop')).toBeNull();

      // Ved navigering frå ferdig-steget skal popupen ikkje blinka før sideskifte
      localStorage.setItem('kryss_onboarding_done', '1');
      document.dispatchEvent(new CustomEvent('kryss:tour-closed', {
        detail: { fromFinishNavigation: true, completed: true },
      }));
      expect(document.getElementById('nyttaar-prompt-backdrop')).toBeNull();

      // Når omvisinga vert lukka vanleg (ferdig, hopp over eller Escape), opnar popupen
      document.dispatchEvent(new CustomEvent('kryss:tour-closed', {
        detail: { fromFinishNavigation: false, completed: true },
      }));
      expect(document.getElementById('nyttaar-prompt-backdrop')).toBeTruthy();

      // Ved seinare besøk (omvising alt fullført) visast popupen direkte
      document.getElementById('nyttaar-prompt-backdrop').remove();
      resetNyttaarInitForTests();
      await initNyttaar();
      expect(document.getElementById('nyttaar-prompt-backdrop')).toBeTruthy();
    });
  });

  describe('2. Header, stilling og saumlaust /nx/-overlegg', () => {
    function buildHeaderDom() {
      const header = document.createElement('header');
      header.className = 'app-header';
      header.innerHTML = `
        <div class="title">
          <span class="app-logo-badge"><img src="/img/vipe-logo.png" alt="Kryss"></span>
          <span id="app-title">Kryss</span>
        </div>
        <a href="/nx/" class="pill nyttaar-pill" id="nyttaar-header-pill" style="display:none;">
          <span class="nyttaar-pill-full">Nyttårs-X</span>
          <span class="nyttaar-pill-short">Nyttårs-X</span>
          <span class="nyttaar-pill-mini">NX</span>
        </a>
        <a href="/nx/" id="nyttaar-menu-link" hidden>🎇 Nyttårs-X</a>
      `;
      container.appendChild(header);
      return {
        header,
        pill: document.getElementById('nyttaar-header-pill'),
        menuLink: document.getElementById('nyttaar-menu-link'),
      };
    }

    it('held headeren uendra når Nyttårskryss-modus er av, og viser stilling når aktiv', () => {
      const { header, pill, menuLink } = buildHeaderDom();

      // Av: ingenting skal visast
      updateNyttaarUI({ active: true, duel: { midthordland: 85, resten: 73, diff: 12 } });
      expect(header.classList.contains('nyttaar-header-active')).toBe(false);
      expect(pill.style.display).toBe('none');
      expect(menuLink.hidden).toBe(true);

      // På innanfor visingsperioden: viser stilling i header-pilla
      localStorage.setItem(NYTTAAR_TEST_DATE_KEY, '2026-12-31');
      setNyttaarModeEnabled(true, { source: 'settings', now: '2026-12-31' });
      updateNyttaarUI({ active: true, duel: { midthordland: 85, resten: 73, diff: 12 } });
      expect(getNyttaarExternalUrl()).toBe(NYTTAAR_INTEGRATED_URL);
      expect(header.classList.contains('nyttaar-header-active')).toBe(true);
      expect(pill.style.display).toBe('inline-flex');
      expect(pill.querySelector('.nyttaar-pill-short').textContent).toContain('M: 85 – R: 73');
      expect(pill.querySelector('.nyttaar-pill-mini').textContent).toBe('85–73');
      expect(menuLink.hidden).toBe(false);

      // Etter 03.01.2027 (04.01.2027): alt i headeren vert skjult automatisk
      updateNyttaarUI({ active: true, duel: { midthordland: 85, resten: 73, diff: 12 } }, '2027-01-04');
      expect(header.classList.contains('nyttaar-header-active')).toBe(false);
      expect(pill.style.display).toBe('none');
      expect(menuLink.hidden).toBe(true);
    });

    it('opnar /nx/ direkte utan overflødig overleggsheader og legg med rein retur-URL', () => {
      const { pill, menuLink } = buildHeaderDom();
      localStorage.setItem(NYTTAAR_TEST_DATE_KEY, '2026-12-31');
      setNyttaarModeEnabled(true, { source: 'settings', now: '2026-12-31' });
      updateNyttaarUI(null);

      const assignSpy = vi.fn();
      vi.stubGlobal('location', {
        href: 'http://localhost:3000/arter.html?gruppe=11#nyttaar',
        origin: 'http://localhost:3000',
        pathname: '/arter.html',
        hash: '#nyttaar',
        assign: assignSpy,
      });
      const replaceStateSpy = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});

      try {
        expect(isNyttaarOverlayOpen()).toBe(false);
        const clickEv = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
        pill.dispatchEvent(clickEv);

        expect(clickEv.defaultPrevented).toBe(true);
        expect(document.getElementById('nyttaar-overlay')).toBeNull();
        expect(document.querySelector('.nyttaar-overlay-bar')).toBeNull();
        expect(document.body.classList.contains('nyttaar-overlay-open')).toBe(false);
        expect(replaceStateSpy).toHaveBeenCalledWith(null, '', 'http://localhost:3000/arter.html?gruppe=11');
        expect(assignSpy).toHaveBeenCalledWith(
          '/nx/?return=http%3A%2F%2Flocalhost%3A3000%2Farter.html%3Fgruppe%3D11',
        );

        assignSpy.mockClear();
        openNyttaarOverlay();
        expect(assignSpy).toHaveBeenCalledWith(getNyttaarPageUrl());
        expect(menuLink.getAttribute('href')).toContain('/nx/');
      } finally {
        vi.unstubAllGlobals();
      }
    });
  });

  describe('3. Feiringsreglar frå EAO-NX (bombe, rakett, konfetti og kladd-sletting)', () => {
    it('følgjer nøyaktige EAO-NX-reglar, ignorerer ubestemte/ikkje-fugl og støttar kladd-sletting', async () => {
      const effectSpy = vi.spyOn(effectsModule, 'triggerNyttaarEffect').mockImplementation(() => {});

      localStorage.setItem(NYTTAAR_TEST_DATE_KEY, '2026-12-31');
      setNyttaarModeEnabled(true, { source: 'settings', now: '2026-12-31' });
      const origIn175 = window.nyttaar.isSpeciesIn175;
      window.nyttaar.isSpeciesIn175 = (tid, name) => tid === 4415 || tid === 4402 || name === 'havørn' || name === 'konglebit';

      try {
        setStatusDataForTests({
          active: true,
          species_list_hordaland: [],
          regions_data: {
            Midthordland: { species_list: [] },
            Nordhordland: { species_list: [] },
            'Indre Hordaland': { species_list: [] },
            Sunnhordland: { species_list: [] },
          },
        });

        // Ubestemte taksa og pattedyr skal aldri feirast
        expect(isIndeterminateSpecies({ norwegian: 'ub. korsnebb' })).toBe(true);
        expect(isIndeterminateSpecies({ latin: 'Loxia sp.' })).toBe(true);
        expect(evaluateSpeciesEventType({ taxonId: 9999, norwegian: 'elg', speciesGroupId: 11 }, 'Midthordland')).toBeNull();

        // 1. Utanfor 175 -> Bombe
        onObservationCommitted(
          { species: { taxonId: 9999, norwegian: 'kongeterne' } },
          { currentPlaceKommune: 'Bergen' },
        );
        expect(effectSpy).toHaveBeenCalledWith('bombe', expect.objectContaining({ speciesName: 'kongeterne' }));
        effectSpy.mockClear();

        // 2. I 175, ny for fylket -> Rakett
        onObservationCommitted(
          { species: { taxonId: 4415, norwegian: 'havørn' } },
          { currentPlaceKommune: 'Bergen' },
        );
        expect(effectSpy).toHaveBeenCalledWith('rakett', expect.objectContaining({ speciesName: 'havørn' }));
        effectSpy.mockClear();

        // 3. Same art i same region -> inga ny feiring
        onObservationCommitted(
          { species: { taxonId: 4415, norwegian: 'havørn' } },
          { currentPlaceKommune: 'Bergen' },
        );
        expect(effectSpy).not.toHaveBeenCalled();

        // 4. Sletting av usend kladd let arten feirast på nytt
        onObservationCommitted(
          { species: { taxonId: 4402, norwegian: 'konglebit' } },
          { currentPlaceKommune: 'Bergen' },
        );
        expect(effectSpy).toHaveBeenCalledWith('rakett', expect.objectContaining({ speciesName: 'konglebit' }));
        effectSpy.mockClear();

        await onObservationDeleted({
          species: { taxonId: 4402, norwegian: 'konglebit' },
          kommune: 'Bergen',
        });

        onObservationCommitted(
          { species: { taxonId: 4402, norwegian: 'konglebit' } },
          { currentPlaceKommune: 'Bergen' },
        );
        expect(effectSpy).toHaveBeenCalledWith('rakett', expect.objectContaining({ speciesName: 'konglebit' }));

        // 5. AO trumfar 175-lista (sett i Nordhordland -> null der, konfetti i Midthordland)
        setStatusDataForTests({
          active: true,
          species_list_hordaland: [
            { taxonId: 4458, norwegianName: 'gransanger', nynorskName: 'gransongar', scientificName: 'Phylloscopus collybita' },
          ],
          regions_data: {
            Nordhordland: {
              species_list: [
                { taxonId: 4458, norwegianName: 'gransanger', nynorskName: 'gransongar', scientificName: 'Phylloscopus collybita' },
              ],
            },
            Midthordland: { species_list: [] },
            'Indre Hordaland': { species_list: [] },
            Sunnhordland: { species_list: [] },
          },
        });

        expect(evaluateSpeciesEventType({ taxonId: 4458, norwegian: 'gransongar' }, 'Nordhordland')).toBeNull();
        expect(evaluateSpeciesEventType({ taxonId: 4458, norwegian: 'gransongar' }, 'Midthordland')).toBe('konfetti');

        // 6. Artsvarsel i DOM
        const rarityEl = document.createElement('div');
        rarityEl.id = 'rarity-warning';
        container.appendChild(rarityEl);
        updateSpeciesAlert({ taxonId: 4458, norwegian: 'gransongar' });
        const alertBox = document.getElementById('nyttaar-species-alert');
        expect(alertBox.style.display).toBe('flex');
        expect(document.getElementById('nyttaar-species-alert-icon').textContent).toBe('🎉');
      } finally {
        window.nyttaar.isSpeciesIn175 = origIn175;
      }
    });
  });

  describe('4. Toppbanner / ticker for nye funn i eigen region', () => {
    it('rullar toppbanner ved nye funn i eigen region, flyttar layout utan å blokkera header og ignorerer andre regionar', () => {
      vi.spyOn(effectsModule, 'triggerNyttaarEffect').mockImplementation(() => {});
      localStorage.setItem(NYTTAAR_TEST_DATE_KEY, '2026-12-31');
      setNyttaarModeEnabled(true, { source: 'settings', now: '2026-12-31' });
      setSelectedRegion('Midthordland');

      // Fyrste poll etablerer baseline (ingen ticker)
      const initial = processPolledLatestEvents({
        active: true,
        latest_events: [
          { species_id: 100, species_name: 'kjøttmeis', region: 'Midthordland', type: 'konfetti' },
        ],
      });
      expect(initial).toEqual([]);
      expect(document.body.classList.contains('nyttaar-ticker-visible')).toBe(false);

      // Nytt funn i annan region skal ikkje rulla
      const otherReg = processPolledLatestEvents({
        active: true,
        latest_events: [
          { species_id: 100, species_name: 'kjøttmeis', region: 'Midthordland', type: 'konfetti' },
          { species_id: 200, species_name: 'kongeørn', region: 'Sunnhordland', type: 'rakett' },
        ],
      });
      expect(otherReg).toEqual([]);
      expect(document.body.classList.contains('nyttaar-ticker-visible')).toBe(false);

      // Nytt funn i eigen region utløyser ticker + body.nyttaar-ticker-visible
      const ownReg = processPolledLatestEvents({
        active: true,
        latest_events: [
          { species_id: 100, species_name: 'kjøttmeis', region: 'Midthordland', type: 'konfetti' },
          { species_id: 200, species_name: 'kongeørn', region: 'Sunnhordland', type: 'rakett' },
          { species_id: 300, species_name: 'havørn', municipality: 'Bergen', region: 'Midthordland', type: 'rakett' },
        ],
      });
      expect(ownReg.length).toBe(1);
      const ticker = document.getElementById('nyttaar-push-ticker');
      expect(ticker.style.display).toBe('flex');
      expect(document.body.classList.contains('nyttaar-ticker-visible')).toBe(true);
      expect(ticker.textContent).toContain('Midthordland');

      // Lukking fjernar ticker-klassa slik at layout hoppar reint tilbake
      dismissPushCelebrationTicker();
      expect(ticker.style.display).toBe('none');
      expect(document.body.classList.contains('nyttaar-ticker-visible')).toBe(false);
    });

    it('er ikkje aktiv når Nyttårskryss-modus er av', () => {
      const triggered = celebratePushedSpecies([
        { species_id: 301, species_name: 'havørn', region: 'Midthordland', type: 'rakett' },
      ]);
      expect(triggered).toEqual([]);
      expect(document.getElementById('nyttaar-push-ticker')).toBeNull();
    });

    it('viser artsnamn i toppbanneret på aktivt språk (nn, nb og en)', () => {
      const ev = {
        species_id: 4507,
        species_name: 'rødstrupe',
        nynorsk_name: 'raudstrupe',
        nameEng: 'European Robin',
        scientific_name: 'Erithacus rubecula',
        municipality: 'Bergen',
        region: 'Midthordland',
        type: 'rakett',
      };

      setLanguage('nn');
      expect(formatPushEventSpeciesName(ev)).toBe('raudstrupe');
      showPushCelebrationTicker([ev], 'Midthordland');
      const ticker = document.getElementById('nyttaar-push-ticker');
      expect(ticker.textContent).toContain('raudstrupe');
      expect(ticker.textContent).not.toContain('rødstrupe');

      setLanguage('nb');
      expect(formatPushEventSpeciesName(ev)).toBe('rødstrupe');
      expect(ticker.textContent).toContain('rødstrupe');

      setLanguage('en');
      expect(formatPushEventSpeciesName(ev)).toBe('European Robin');
      expect(ticker.textContent).toContain('European Robin');
    });

    it('berikar toppbanneret med nynorsk og engelsk namn frå lokal artsliste når hendinga manglar det', async () => {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
        if (String(url).includes('/data/norske_arter.json')) {
          return {
            ok: true,
            status: 200,
            json: async () => [
              {
                id: 4507,
                taxonId: 4507,
                norwegian: 'rødstrupe',
                nameNob: 'rødstrupe',
                nynorsk: 'raudstrupe',
                nameNno: 'raudstrupe',
                latin: 'Erithacus rubecula',
                latinName: 'Erithacus rubecula',
                nameEng: 'European Robin',
              },
            ],
          };
        }
        return { ok: false, status: 404, json: async () => ({}) };
      });

      setLanguage('nn');
      const ev = {
        species_id: 4507,
        species_name: 'rødstrupe',
        region: 'Midthordland',
        type: 'rakett',
      };
      showPushCelebrationTicker([ev], 'Midthordland');
      await new Promise((resolve) => setTimeout(resolve, 20));
      const ticker = document.getElementById('nyttaar-push-ticker');
      expect(ticker.textContent).toContain('raudstrupe');
      expect(ticker.textContent).not.toContain('rødstrupe');

      // Byter til engelsk: ventar på engelske-artsnavn og oppdaterer tickeren
      setLanguage('en');
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(ticker.textContent).toContain('European Robin');
    });

    it('sendar lokalisert artsnamn til triggerNyttaarEffect i celebratePushedSpecies', () => {
      const spy = vi.spyOn(effectsModule, 'triggerNyttaarEffect').mockImplementation(() => {});
      localStorage.setItem(NYTTAAR_TEST_DATE_KEY, '2026-12-30');
      setNyttaarModeEnabled(true, { source: 'settings', now: '2026-12-30' });
      setSelectedRegion('Midthordland');
      setLanguage('nn');

      celebratePushedSpecies([
        {
          species_id: 4507,
          species_name: 'rødstrupe',
          nynorsk_name: 'raudstrupe',
          region: 'Midthordland',
          type: 'konfetti',
        },
      ]);

      expect(spy).toHaveBeenCalledWith('konfetti', expect.objectContaining({ speciesName: 'raudstrupe' }));
    });
  });

  describe('5. Isolert push-abonnement på /nx/ (ingen konflikt med Kryss sitt rot-scope /)', () => {
    it('registrerer /nx/sw.js på scope /nx/ utan å røra rot-scope /', async () => {
      const unsubscribeMock = vi.fn().mockResolvedValue(true);
      const fakeSub = {
        endpoint: 'https://push.example/nx-1',
        options: {},
        toJSON: () => ({ endpoint: 'https://push.example/nx-1', keys: { p256dh: 'a', auth: 'b' } }),
        unsubscribe: unsubscribeMock,
      };
      const fakeReg = {
        active: { postMessage: vi.fn() },
        pushManager: {
          getSubscription: vi.fn().mockResolvedValueOnce(null).mockResolvedValue(fakeSub),
          subscribe: vi.fn().mockResolvedValue(fakeSub),
        },
      };
      const getRegistration = vi.fn().mockResolvedValueOnce(null).mockResolvedValue(fakeReg);
      const register = vi.fn().mockResolvedValue(fakeReg);

      vi.stubGlobal('Notification', {
        permission: 'granted',
        requestPermission: vi.fn().mockResolvedValue('granted'),
      });
      vi.stubGlobal('PushManager', function PushManager() {});
      Object.defineProperty(navigator, 'serviceWorker', {
        configurable: true,
        value: { getRegistration, register, addEventListener: vi.fn() },
      });

      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
        if (String(url).includes('/push/key')) {
          return { ok: true, status: 200, json: async () => ({ publicKey: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U' }) };
        }
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      });

      const res = await registerNyttaarPush('Nordhordland');
      expect(res).toEqual({ success: true, region: 'Nordhordland' });
      expect(getRegistration).toHaveBeenCalledWith(NYTTAAR_PUSH_SW_SCOPE);
      expect(getRegistration).not.toHaveBeenCalledWith('/');
      expect(register).toHaveBeenCalledWith(NYTTAAR_PUSH_SW_URL, { scope: NYTTAAR_PUSH_SW_SCOPE });
      expect(fetchSpy).toHaveBeenCalledWith('/api/nyttars-x/push/subscribe', expect.objectContaining({ method: 'POST' }));

      const unsubRes = await unregisterNyttaarPush();
      expect(unsubRes.success).toBe(true);
      expect(unsubscribeMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('6. Feltvenleg tastaturskjerma sjekk og omsetjingar', () => {
    it('gjenkjenner aktiv skriving og tommeltastatur', () => {
      const inp = document.createElement('input');
      container.appendChild(inp);
      inp.focus();
      expect(isUserTyping()).toBe(true);
      inp.blur();
      expect(isUserTyping()).toBe(false);
      document.body.classList.add('felt-kb-open');
      expect(isUserTyping()).toBe(true);
    });

    it('støttar nynorsk, bokmål og engelsk for Nyttårskryss-tekstar', () => {
      setLanguage('nn');
      expect(t('nyttaar.alert.bomb.body')).toBe('Aldri før registrert i historia til konkurransen!');
      setLanguage('nb');
      expect(t('nyttaar.alert.bomb.body')).toBe('Aldri før registrert i konkurransens historie!');
      setLanguage('en');
      expect(t('nyttaar.alert.bomb.body')).toBe('Never recorded before in competition history!');
    });
  });
});
