import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import nb from '../../public/js/i18n/nb.js';
import nn from '../../public/js/i18n/nn.js';
import { chooseItem } from '../../public/js/species-search.js';
import { commitObservation } from '../../public/js/observation-commit.js';
import {
  ONBOARDING_STORAGE_KEY,
  TOUR_START_EVENT,
  TOUR_STEPS,
  closeTour,
  hasCompletedOnboarding,
  initOnboardingTour,
  isTourActive,
  resetOnboarding,
  startTour,
} from '../../public/js/onboarding-tour.js';

function rect(left, top, width, height) {
  return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top };
}

function createMockAdapter() {
  let obsCount = 0;
  let backup = null;
  const state = {
    backedUp: 0,
    restored: 0,
    demoPosApplied: 0,
    demoSitesEnsured: 0,
    sitePrepared: 0,
    speciesPrepared: 0,
    sixPillsEnsured: 0,
    demoLocationEnsured: 0,
    demoSpeciesEnsured: 0,
    registerObsPrepared: 0,
    demo20Populated: 0,
    listTitleRefreshed: 0,
    sheetClosed: 0,
    keyboardClosed: 0,
    realUserData: 'ekte-brukar-data',
    selectedSpecies: null,
  };
  return {
    state,
    setObsCount(n) {
      obsCount = n;
    },
    setSelectedSpecies(sp) {
      state.selectedSpecies = sp;
    },
    backupUserState() {
      state.backedUp += 1;
      backup = { realUserData: state.realUserData, obsCount, selectedSpecies: state.selectedSpecies };
    },
    restoreUserState() {
      state.restored += 1;
      if (backup) {
        state.realUserData = backup.realUserData;
        obsCount = backup.obsCount;
        state.selectedSpecies = backup.selectedSpecies;
        backup = null;
      }
      const confirm = document.getElementById('clear-observations-confirm-modal');
      confirm?.remove();
    },
    ensureDemoSitesAroundPosition() {
      state.demoSitesEnsured += 1;
    },
    applyDemoPosition() {
      state.demoPosApplied += 1;
    },
    prepareSiteStep() {
      state.sitePrepared += 1;
    },
    ensureDemoLocationSelected() {
      state.demoLocationEnsured += 1;
    },
    prepareSpeciesStep({ preserveIfCompleted = false } = {}) {
      state.speciesPrepared += 1;
      this.ensureDemoLocationSelected();
      if (!preserveIfCompleted) {
        state.selectedSpecies = null;
        const input = document.getElementById('search');
        if (input) {
          input.value = '';
          input.classList.remove('species-selected');
        }
        const results = document.getElementById('results');
        if (results) results.innerHTML = '';
      }
    },
    hasSelectedSpecies() {
      return Boolean(state.selectedSpecies);
    },
    ensureSixPillsForStep6() {
      state.sixPillsEnsured += 1;
      this.ensureDemoLocationSelected();
    },
    ensureDemoSpeciesSelected() {
      state.demoSpeciesEnsured += 1;
      this.ensureDemoLocationSelected();
      state.realUserData = 'midt-i-demo';
      if (!state.selectedSpecies) {
        state.selectedSpecies = { taxonId: 4374, taxonName: 'Parus major', norwegianName: 'Kjøttmeis' };
      }
    },
    prepareRegisterObsStep() {
      state.registerObsPrepared += 1;
      this.ensureDemoSpeciesSelected();
    },
    populateDemoObservations20() {
      state.demo20Populated += 1;
      obsCount = 20;
      const list = document.getElementById('obs-list');
      if (list) {
        list.innerHTML = Array.from({ length: 20 }, (_, i) => (
          `<div class="obs-item"><button type="button" class="delete-obs-btn" data-index="${i}">🗑</button></div>`
        )).join('');
        list.querySelectorAll('.delete-obs-btn').forEach((btn, idx) => {
          btn.getBoundingClientRect = () => rect(320, 180 + idx * 42, 32, 32);
        });
      }
    },
    getObservationCount() {
      return obsCount;
    },
    refreshListTitle() {
      state.listTitleRefreshed += 1;
    },
    openListSheet() {
      const bd = document.getElementById('felt-sheet-backdrop');
      const sh = document.getElementById('felt-sheet');
      if (bd) bd.hidden = false;
      if (sh) {
        sh.classList.remove('is-site', 'is-menu');
        sh.classList.add('is-list');
      }
    },
    openMenuSheet() {
      const bd = document.getElementById('felt-sheet-backdrop');
      const sh = document.getElementById('felt-sheet');
      if (bd) bd.hidden = false;
      if (sh) {
        sh.classList.remove('is-site', 'is-list');
        sh.classList.add('is-menu');
      }
    },
    closeSheet() {
      state.sheetClosed += 1;
      const bd = document.getElementById('felt-sheet-backdrop');
      const sh = document.getElementById('felt-sheet');
      if (bd) bd.hidden = true;
      if (sh) sh.classList.remove('is-site', 'is-list', 'is-menu');
    },
    closeKeyboard() {
      state.keyboardClosed += 1;
    },
    syncAll() {},
  };
}

function mountPage() {
  document.body.innerHTML = `
    <header class="app-header">
      <button id="mode-pill">Felt</button>
      <button id="offline-mode-toggle">Hybrid</button>
      <div class="header-actions">
        <a id="ao-status-dot">Logg inn</a>
        <div class="species-group-nav">
          <button id="species-group-trigger" type="button">🦉</button>
          <div class="species-group-menu">
            <div class="species-group-menu-list">
              <a class="species-group-menu-item" data-group-id="8" href="/">🦉 Fuglar</a>
              <a class="species-group-menu-item" data-group-id="1" href="/arter.html">🦌 Pattedyr</a>
            </div>
          </div>
        </div>
      </div>
    </header>
    <div id="felt-location-map-card">
      <div id="felt-site-empty-card">Ingen lokalitet vald</div>
      <div id="loc-pinned" style="display:none"></div>
      <div class="felt-mini-map-controls">
        <button id="felt-mini-map-recenter" type="button">GPS</button>
      </div>
    </div>
    <div id="art-antall-row">
      <div id="search-wrap">
        <input id="search" type="text" />
        <button type="button" class="tale-knapp" data-tale-felt="art">🎙️</button>
      </div>
      <input id="count" type="number" value="1" />
    </div>
    <div class="results-anchor">
      <div id="results" class="results" role="listbox"></div>
    </div>
    <div id="felt-thumb-kb" hidden></div>
    <div id="felt-cockpit-grid">
      <div class="felt-cockpit-top">
        <button id="felt-btn-extra" type="button">Detaljar</button>
      </div>
      <div id="felt-attr-row"></div>
      <div id="felt-activity-block">
        <div id="felt-activity-grid">
          <div class="felt-activity-row" data-row="0">
            <button type="button" class="felt-act-btn" data-felt-act-val="23" data-felt-act-nb="Stasjonær">Stasjonær</button>
          </div>
          <div class="felt-activity-row" data-row="1"></div>
        </div>
      </div>
    </div>
    <nav id="felt-bottom-nav">
      <button type="button" data-felt-nav="list">Liste / Send</button>
      <button type="button" data-felt-nav="snakk">Snakk</button>
      <button type="button" data-felt-nav="menu">Meny</button>
    </nav>
    <div id="felt-sheet-backdrop" hidden>
      <div id="felt-sheet">
        <div id="felt-sheet-header"><h2 id="felt-sheet-title">Liste</h2></div>
        <div id="felt-sheet-body" class="felt-sheet-body">
          <div id="obs-list-toolbar"></div>
          <div id="obs-list"></div>
          <fieldset class="section-handlinger">
            <a href="/profil.html" id="ao-login-cta">Logg inn CTA</a>
            <button id="ao-direct-btn" type="button">Publiser</button>
            <button id="copy-open-btn" type="button">Kopier & åpne</button>
            <button id="share-btn" type="button">Del</button>
            <button id="clear-btn" type="button">Tøm liste</button>
          </fieldset>
          <div id="felt-menu-panel">
            <a href="/settings.html">Innstillingar</a>
          </div>
        </div>
      </div>
    </div>
    <div id="extra-fields-modal" style="display:none">
      <div>
        <div id="extra-fields-scroll-body">
          <input type="date" id="extra-hide-until" />
        </div>
        <button type="button" id="extra-fields-close-btn">Lat att</button>
      </div>
    </div>`;

  const layout = {
    '.app-header': rect(0, 0, 390, 48),
    '.header-actions': rect(220, 8, 162, 32),
    '#ao-status-dot': rect(280, 10, 62, 28),
    '#species-group-trigger': rect(348, 10, 32, 28),
    '.species-group-menu': rect(180, 44, 200, 140),
    '.species-group-menu-list': rect(184, 48, 192, 132),
    '.species-group-menu-item[data-group-id="8"]': rect(186, 52, 188, 42),
    '#felt-location-map-card': rect(0, 48, 390, 260),
    '#felt-site-empty-card': rect(120, 56, 150, 30),
    '.felt-mini-map-controls': rect(328, 200, 54, 96),
    '#felt-mini-map-recenter': rect(332, 204, 46, 44),
    '#art-antall-row': rect(10, 316, 370, 46),
    '#search-wrap': rect(10, 316, 260, 44),
    '#results': rect(10, 210, 370, 102),
    '#felt-thumb-kb': rect(10, 366, 370, 190),
    '.tale-knapp[data-tale-felt="art"]': rect(238, 325, 26, 26),
    '#felt-cockpit-grid': rect(10, 370, 370, 260),
    '.felt-cockpit-top': rect(10, 370, 370, 74),
    '#felt-btn-extra': rect(14, 374, 110, 64),
    '#felt-activity-block': rect(10, 460, 370, 120),
    '#felt-activity-grid': rect(10, 464, 370, 112),
    '.felt-act-btn': rect(14, 468, 92, 40),
    '#felt-bottom-nav': rect(0, 786, 390, 58),
    '[data-felt-nav="list"]': rect(10, 790, 86, 48),
    '[data-felt-nav="snakk"]': rect(150, 790, 86, 48),
    '[data-felt-nav="menu"]': rect(294, 790, 86, 48),
    '#felt-sheet': rect(0, 100, 390, 744),
    '#felt-sheet-header': rect(0, 100, 390, 52),
    '.felt-sheet-body': rect(0, 152, 390, 692),
    '#obs-list-toolbar': rect(12, 156, 366, 34),
    '#obs-list': rect(12, 194, 366, 360),
    '.section-handlinger': rect(12, 560, 366, 210),
    '#clear-btn': rect(16, 720, 358, 42),
    '#felt-sheet-body a[href="/settings.html"]': rect(16, 420, 358, 48),
    '#extra-fields-modal': rect(0, 0, 390, 844),
    '#extra-fields-modal > div': rect(16, 24, 358, 796),
    '#extra-fields-scroll-body': rect(24, 70, 342, 680),
    '#extra-hide-until': rect(32, 220, 320, 42),
    '#extra-fields-close-btn': rect(240, 764, 120, 42),
  };

  Object.entries(layout).forEach(([sel, r]) => {
    const el = document.querySelector(sel);
    if (el) el.getBoundingClientRect = () => r;
  });

  const extraScroll = document.getElementById('extra-fields-scroll-body');
  Object.defineProperty(extraScroll, 'scrollHeight', { value: 1200, configurable: true });
  Object.defineProperty(extraScroll, 'clientHeight', { value: 400, configurable: true });
  Object.defineProperty(extraScroll, 'scrollTop', { value: 0, writable: true, configurable: true });

  const sheetBody = document.querySelector('#felt-sheet .felt-sheet-body');
  Object.defineProperty(sheetBody, 'scrollHeight', { value: 1400, configurable: true });
  Object.defineProperty(sheetBody, 'clientHeight', { value: 500, configurable: true });
  Object.defineProperty(sheetBody, 'scrollTop', { value: 0, writable: true, configurable: true });

  // Simuler opning/lukking av artsgruppemeny og ekstra-modal i jsdom
  const trigger = document.getElementById('species-group-trigger');
  const menu = document.querySelector('.species-group-menu');
  trigger.addEventListener('click', () => menu.classList.toggle('open'));

  const extraBtn = document.getElementById('felt-btn-extra');
  const extraModal = document.getElementById('extra-fields-modal');
  const extraClose = document.getElementById('extra-fields-close-btn');
  extraBtn.addEventListener('click', () => {
    extraModal.style.display = 'flex';
  });
  extraClose.addEventListener('click', () => {
    extraModal.style.display = 'none';
  });
}

const counter = () => document.querySelector('.kt-counter')?.textContent;
const clickBtn = (kt) => document.querySelector(`[data-kt="${kt}"]`)?.click();

function expectedOffsetDate(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return { iso: `${yyyy}-${mm}-${dd}`, date: `${dd}.${mm}.${yyyy}` };
}

describe('omvisingas 16 steg og i18n', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem('app_language_v1', 'nn');
    mountPage();
    Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 844, configurable: true });
  });

  afterEach(() => {
    closeTour();
    vi.useRealTimers();
  });

  it('har nøyaktig 16 unike steg i riktig rekkjefølgje', () => {
    expect(TOUR_STEPS.map((s) => s.id)).toEqual([
      'login',
      'species-group',
      'pick-birds',
      'gps',
      'select-site',
      'select-species',
      'activities',
      'open-extra',
      'scroll-close-extra',
      'register-obs',
      'open-list',
      'scroll-send',
      'voice',
      'open-menu',
      'settings-info',
      'finish',
    ]);
  });

  it('alle 16 steg og tilleggsnøklar finst i både nynorsk og bokmål', () => {
    const keys = [
      'felt.site.loading',
      'tour.dialog_label',
      'tour.step_aria',
      'tour.prev',
      'tour.next',
      'tour.skip',
      'tour.done',
      'tour.menu_item',
      'tour.force_badge',
      'tour.demo_gps_btn',
      'tour.demo_gps_failed',
      'tour.demo_send_blocked',
      'tour.step.gps.body_waiting',
      'tour.step.activities.task_same_row',
      'tour.step.activities.task_cross_row',
      'tour.step.activities.task_scroll',
    ];
    TOUR_STEPS.forEach((s) => keys.push(`tour.step.${s.id}.title`, `tour.step.${s.id}.body`));
    keys.forEach((k) => {
      expect(nn[k], `nn mangler ${k}`).toBeTruthy();
      expect(nb[k], `nb mangler ${k}`).toBeTruthy();
    });
    expect(nn['tour.step.select-site.body']).toContain('Trykk på ein lokalitet (grøn/gul sirkel eller polygon)');
    expect(nb['tour.step.select-site.body']).toContain('Trykk på en lokalitet (grønn/gul sirkel eller polygon)');
    expect(nn['tour.step.select-species.body']).toContain('Trykk i søkjefeltet og skriv inn');
    expect(nb['tour.step.select-species.body']).toContain('Trykk i søkefeltet og skriv inn');
    expect(nn['tour.step.scroll-close-extra.body']).toBe('Her kan du leggja til fleire detaljar om funnet, i tillegg til å skjula det og leggja til bilete.');
    expect(nb['tour.step.scroll-close-extra.body']).toBe('Her kan du legge til flere detaljer om funnet, i tillegg til å skjule det og legge til bilde.');
    expect(nn['tour.step.scroll-send.body']).toContain('Her er eit oversyn over observasjonane');
    expect(nb['tour.step.scroll-send.body']).toContain('Her er en oversikt over observasjonene');
    expect(nn['tour.step.settings-info.body']).toContain('Frå menyen finn du vegen til meir hjelp');
    expect(nb['tour.step.settings-info.body']).toContain('Fra menyen finner du veien til mer hjelp');
    expect(nn['tour.step.finish.body']).toBe('Ferdig! Du er no klar til å ta i bruk appen.');
    expect(nb['tour.step.finish.body']).toBe('Ferdig! Du er nå klar til å ta i bruk appen.');
  });

  it('steg 1 opnar med 1/16, Neste aktiv og 1 fullskjerms blocker', () => {
    const adapter = createMockAdapter();
    expect(startTour({ adapter })).toBe(true);
    expect(counter()).toBe('1/16');
    expect(document.querySelector('[data-kt="prev"]').disabled).toBe(true);
    expect(document.querySelector('[data-kt="next"]').disabled).toBe(false);
    expect(document.querySelector('.kt-badge').hidden).toBe(true);
    expect(document.querySelectorAll('.kt-blocker')).toHaveLength(1);
    expect(document.body.dataset.kryssTour).toBe('1');
  });

  it('steg 2 tvingar trykk på ugla, steg 3 tillèt Neste med det same', () => {
    vi.useFakeTimers();
    const adapter = createMockAdapter();
    startTour({ startAt: 1, adapter });
    expect(counter()).toBe('2/16');
    // Neste-knapp er låst på steg 2
    expect(document.querySelector('[data-kt="next"]').disabled).toBe(true);
    expect(document.querySelector('.kt-badge').hidden).toBe(false);
    expect(document.querySelectorAll('.kt-blocker').length).toBeGreaterThanOrEqual(2);

    // Trykk på Neste skal ikkje gå vidare
    clickBtn('next');
    expect(counter()).toBe('2/16');

    // ArrowRight skal heller ikkje gå vidare
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(counter()).toBe('2/16');

    // Trykk på ugleknappen tvingar hopp til steg 3
    document.getElementById('species-group-trigger').click();
    vi.advanceTimersByTime(150);
    expect(counter()).toBe('3/16');

    // Steg 3 har Neste-knapp aktiv med det same
    expect(document.querySelector('[data-kt="next"]').disabled).toBe(false);

    // Hopp over og Escape verkar alltid
    clickBtn('skip');
    expect(isTourActive()).toBe(false);
    expect(hasCompletedOnboarding()).toBe(true);
  });

  it('steg 2 og 3: tvingar trykk på ugleknappen og vel Fuglar eller trykkjer Neste', () => {
    vi.useFakeTimers();
    const adapter = createMockAdapter();
    startTour({ startAt: 1, adapter });

    // Fase A: trykk på ugleknappen
    document.getElementById('species-group-trigger').click();
    vi.advanceTimersByTime(150);
    expect(counter()).toBe('3/16');

    // Steg 3: vel Fuglar
    document.dispatchEvent(new CustomEvent('speciesgroup:tour-selected', { detail: { groupId: '8' } }));
    vi.advanceTimersByTime(150);
    expect(counter()).toBe('4/16');
  });

  it('steg 11 (open-list): går automatisk vidare når Liste/Send blir opna via felt:sheet-opened', () => {
    vi.useFakeTimers();
    const adapter = createMockAdapter();
    startTour({ startAt: 10, adapter });
    expect(counter()).toBe('11/16');

    document.dispatchEvent(new CustomEvent('felt:sheet-opened', { detail: { kind: 'list' } }));
    vi.advanceTimersByTime(150);
    expect(counter()).toBe('12/16');
  });

  it('steg 4: GPS-feil viser demo-posisjon-knapp som let brukaren gå vidare til steg 5', () => {
    vi.useFakeTimers();
    const adapter = createMockAdapter();
    startTour({ startAt: 3, adapter });
    expect(counter()).toBe('4/16');

    document.getElementById('felt-mini-map-recenter').click();
    expect(document.querySelector('.kt-body').textContent).toBe(nn['tour.step.gps.body_waiting']);

    vi.advanceTimersByTime(4600);
    const fallbackBtn = document.querySelector('[data-kt-action="demo-gps"]');
    expect(fallbackBtn).not.toBeNull();
    fallbackBtn.click();
    vi.advanceTimersByTime(100);
    expect(adapter.state.demoPosApplied).toBe(1);
    expect(counter()).toBe('5/16');
  });

  it('steg 5 og 6: vel lokalitet, søk opp og vel art via trefflista og gå vidare til steg 7', () => {
    vi.useFakeTimers();
    const adapter = createMockAdapter();
    startTour({ startAt: 4, adapter });
    expect(adapter.state.sitePrepared).toBe(1);

    document.dispatchEvent(new CustomEvent('lokalitet:valgt'));
    vi.advanceTimersByTime(150);
    expect(counter()).toBe('6/16');
    expect(adapter.state.speciesPrepared).toBe(1);

    // Lys opp artssøkefelt og treffliste, vel art med ekte chooseItem()
    const resultsEl = document.getElementById('results');
    const searchInput = document.getElementById('search');
    const countInput = document.getElementById('count');
    const pickedSpecies = {
      taxonId: 4373,
      taxonName: 'Cyanistes caeruleus',
      norwegianName: 'Blåmeis',
      nameNob: 'Blåmeis',
      nameNno: 'Blåmeis',
      speciesGroupId: '8',
    };
    const searchState = {
      currentResults: [pickedSpecies],
      selectedSpecies: null,
      activeIndex: -1,
      debounceTimer: null,
    };
    const searchDom = {
      input: searchInput,
      resultsEl,
      countInput,
      countUnknownCheckbox: null,
    };
    chooseItem(0, searchState, searchDom, { updateSectionStates: () => {} });
    adapter.setSelectedSpecies(searchState.selectedSpecies);
    vi.advanceTimersByTime(150);

    expect(counter()).toBe('7/16');
    expect(adapter.state.selectedSpecies?.norwegianName).toBe('Blåmeis');
  });

  it('steg 7: krev alle tre aktivitetsoppgåvene (same rad, mellom rader og siderulling)', () => {
    vi.useFakeTimers();
    const adapter = createMockAdapter();
    startTour({ startAt: 6, adapter });
    expect(adapter.state.sixPillsEnsured).toBe(1);
    expect(document.querySelectorAll('.kt-check-item')).toHaveLength(3);

    document.dispatchEvent(new CustomEvent('felt:activity-reordered', { detail: { sameRow: true, crossRow: false } }));
    expect(document.querySelector('[data-task="same-row"]').classList.contains('is-done')).toBe(true);
    expect(counter()).toBe('7/16');

    document.dispatchEvent(new CustomEvent('felt:activity-scrolled'));
    expect(document.querySelector('[data-task="scroll"]').classList.contains('is-done')).toBe(true);
    expect(counter()).toBe('7/16');

    document.dispatchEvent(new CustomEvent('felt:activity-reordered', { detail: { sameRow: false, crossRow: true } }));
    expect(document.querySelector('[data-task="cross-row"]').classList.contains('is-done')).toBe(true);
    vi.advanceTimersByTime(450);
    expect(counter()).toBe('8/16');
  });

  it('steg 8 og 9: opnar Fleire detaljar, informerer om funnet og lukkar med Lat att', () => {
    vi.useFakeTimers();
    const adapter = createMockAdapter();
    startTour({ startAt: 7, adapter });
    expect(adapter.state.demoLocationEnsured).toBe(1);

    // Steg 8 (open-extra)
    document.getElementById('felt-btn-extra').click();
    vi.advanceTimersByTime(250);
    expect(counter()).toBe('9/16');

    // Steg 9: Fleire detaljar
    expect(document.querySelector('.kt-body').textContent).toBe(nn['tour.step.scroll-close-extra.body']);
    document.getElementById('extra-fields-close-btn').click();
    vi.advanceTimersByTime(250);
    expect(counter()).toBe('10/16');
  });

  it('steg 10: tvingar å registrera art ved å trykkja på snøggknapp', () => {
    vi.useFakeTimers();
    const adapter = createMockAdapter();
    const selectedSpecies = {
      taxonId: 4373,
      taxonName: 'Cyanistes caeruleus',
      norwegianName: 'Blåmeis',
      nameNob: 'Blåmeis',
      nameNno: 'Blåmeis',
      speciesGroupId: '8',
    };
    adapter.setSelectedSpecies(selectedSpecies);

    const placeInput = document.createElement('input');
    placeInput.value = 'Østensjøvannet (demo)';
    const activitySelect = document.createElement('select');
    const actOpt = document.createElement('option');
    actOpt.value = '23';
    actOpt.textContent = 'Stasjonær';
    activitySelect.appendChild(actOpt);
    activitySelect.selectedIndex = 0;

    const appState = {
      observations: [],
      selectedSpecies,
      currentPlaceName: 'Østensjøvannet (demo)',
      currentPlaceId: -9001,
      currentPosition: { lat: 59.892, lon: 10.829 },
      currentResults: [],
      activeIndex: -1,
    };
    const obsDom = {
      placeInput,
      input: document.getElementById('search'),
      countInput: document.getElementById('count'),
      activitySelect,
      activitySubmitBtn: document.createElement('button'),
      ageSelect: document.createElement('select'),
      genderSelect: document.createElement('select'),
      countEstimatedCheckbox: null,
      countUnknownCheckbox: null,
      extraUncertain: null,
      extraNotSpontaneous: null,
      extraInteresting: null,
      extraNotRefound: null,
      extraNotFound: null,
      extraSecondhand: null,
      extraPrivateComment: null,
      extraComment: null,
      extraHideUntil: document.getElementById('extra-hide-until'),
      extraPhotoValue: null,
      rarityWarning: null,
      rarityWarningHeader: null,
      rarityWarningBody: null,
    };

    const actBtn = document.querySelector('#felt-activity-grid .felt-act-btn');
    actBtn.addEventListener('click', () => {
      commitObservation(appState, obsDom, {
        doRenderObservations: () => {
          adapter.setObsCount(appState.observations.length);
        },
        saveState: () => true,
        renderResults: () => {},
        updateSectionStates: () => {},
      });
    });

    startTour({ startAt: 9, adapter });
    expect(counter()).toBe('10/16');
    expect(document.querySelector('[data-kt="next"]').disabled).toBe(true);
    expect(adapter.state.registerObsPrepared).toBe(1);
    expect(adapter.state.selectedSpecies?.norwegianName).toBe('Blåmeis');

    // Neste-knapp kan ikkje gå vidare utan registrering
    clickBtn('next');
    expect(counter()).toBe('10/16');

    actBtn.click();
    vi.advanceTimersByTime(160);

    expect(appState.observations).toHaveLength(1);
    expect(appState.observations[0].species.taxonName).toBe('Cyanistes caeruleus');
    expect(counter()).toBe('11/16');
  });

  it('steg 10–12: registrer demo-funn, opne liste og vis oversyn over observasjonar og sending', () => {
    vi.useFakeTimers();
    const adapter = createMockAdapter();
    startTour({ startAt: 9, adapter });
    expect(adapter.state.demoSpeciesEnsured).toBe(1);

    // Steg 10: observation:committed
    document.dispatchEvent(new CustomEvent('observation:committed'));
    vi.advanceTimersByTime(250);
    expect(counter()).toBe('11/16');

    // Steg 11: opne liste
    adapter.openListSheet();
    document.querySelector('[data-felt-nav="list"]').click();
    vi.advanceTimersByTime(250);
    expect(counter()).toBe('12/16');
    expect(adapter.state.demo20Populated).toBe(1);

    // Sperre mot ekte sending/innlogging under omvisinga
    document.getElementById('share-btn').click();
    expect(document.querySelector('.kt-hint').textContent).toBe(nn['tour.demo_send_blocked']);

    // Steg 12: lyser opp liste og send-boks, Neste er aktiv
    expect(document.querySelector('[data-kt="next"]').disabled).toBe(false);
    expect(document.querySelector('.kt-body').textContent).toBe(nn['tour.step.scroll-send.body']);
    clickBtn('next');
    expect(counter()).toBe('13/16');
  });

  it('steg 13–16: tale-piler, opne Meny, heile menyen opplyst og fullføring gjenopprettar ekte data', () => {
    vi.useFakeTimers();
    const adapter = createMockAdapter();
    startTour({ startAt: 12, adapter });
    expect(counter()).toBe('13/16');
    expect(document.querySelectorAll('.kt-arrow-line')).toHaveLength(2);

    clickBtn('next');
    expect(counter()).toBe('14/16');

    adapter.openMenuSheet();
    document.querySelector('[data-felt-nav="menu"]').click();
    vi.advanceTimersByTime(250);
    expect(counter()).toBe('15/16');
    expect(document.querySelector('.kt-body').textContent).toContain('Frå menyen finn du vegen til meir hjelp');

    clickBtn('next');
    expect(counter()).toBe('16/16');
    expect(hasCompletedOnboarding()).toBe(true);
    expect(document.querySelector('.kt-body').textContent).toBe('Ferdig! Du er no klar til å ta i bruk appen.');

    const settingsLink = document.querySelector('#felt-sheet-body a[href="/settings.html"]');
    settingsLink.addEventListener('click', (e) => e.preventDefault());
    settingsLink.click();
    expect(isTourActive()).toBe(false);
    expect(adapter.state.restored).toBe(1);
    expect(adapter.state.realUserData).toBe('ekte-brukar-data');
  });

  it('gjenopprettar brukardata ved Hopp over og Escape, og held kortet innanfor 360x640 skjerm', () => {
    Object.defineProperty(window, 'innerWidth', { value: 360, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 640, configurable: true });
    const adapter = createMockAdapter();
    startTour({ startAt: 11, adapter }); // Steg 12 (scroll-send)
    const card = document.querySelector('.kt-card');
    const top = parseFloat(card.style.top);
    const left = parseFloat(card.style.left);
    expect(top).toBeGreaterThanOrEqual(8);
    expect(left).toBeGreaterThanOrEqual(8);
    expect(top).toBeLessThan(640);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(isTourActive()).toBe(false);
    expect(adapter.state.restored).toBe(1);
    expect(adapter.getObservationCount()).toBe(0);
    expect(document.body.dataset.kryssTour).toBeUndefined();
  });

  it('opnar ikkje automatisk i jsdom, men kryss:start-tour startar omvisinga når sida er ledig', () => {
    vi.useFakeTimers();
    const adapter = createMockAdapter();
    window.localStorage.setItem(ONBOARDING_STORAGE_KEY, '1');
    initOnboardingTour({ autoStart: true, adapter });
    vi.advanceTimersByTime(2000);
    expect(isTourActive()).toBe(false);

    document.dispatchEvent(new CustomEvent(TOUR_START_EVENT));
    vi.advanceTimersByTime(1000);
    expect(isTourActive()).toBe(true);
    expect(counter()).toBe('1/16');
  });

  it('steg 9: held kortet øvst og heile dialogboksen udimma, med ring på rullekropp og Lat att', () => {
    vi.useFakeTimers();
    const adapter = createMockAdapter();
    const extraModal = document.getElementById('extra-fields-modal');
    const extraDialog = document.querySelector('#extra-fields-modal > div');
    extraModal.style.alignItems = 'center';
    extraDialog.style.maxHeight = '85vh';

    startTour({ startAt: 8, adapter });
    expect(counter()).toBe('9/16');

    const maskCoversDialog = () => {
      const dr = extraDialog.getBoundingClientRect();
      const cuts = Array.from(document.querySelectorAll('#kt-cut rect[fill="#000"]')).map((el) => ({
        left: parseFloat(el.getAttribute('x')),
        top: parseFloat(el.getAttribute('y')),
        right: parseFloat(el.getAttribute('x')) + parseFloat(el.getAttribute('width')),
        bottom: parseFloat(el.getAttribute('y')) + parseFloat(el.getAttribute('height')),
      }));
      return cuts.some((c) => c.left <= dr.left && c.top <= dr.top && c.right >= dr.right && c.bottom >= dr.bottom);
    };

    const card = document.querySelector('.kt-card');
    expect(card.dataset.place).toBe('above');
    expect(parseFloat(card.style.top)).toBe(8);
    expect(extraModal.style.alignItems).toBe('flex-start');
    expect(parseFloat(extraDialog.style.marginTop)).toBeGreaterThanOrEqual(190);
    expect(parseFloat(extraDialog.style.maxHeight)).toBeGreaterThan(140);
    expect(maskCoversDialog()).toBe(true);

    const rings = Array.from(document.querySelectorAll('.kt-ring'));
    expect(rings).toHaveLength(1);
    expect(rings[0].style.left).toBe('234px');
    expect(rings[0].style.top).toBe('758px');
    expect(rings[0].style.width).toBe('132px');
    expect(rings[0].style.height).toBe('54px');

    // Lukking av dialogen gjenopprettar inline-stilane på modal og dialogboks
    document.getElementById('extra-fields-close-btn').click();
    vi.advanceTimersByTime(200);
    expect(counter()).toBe('10/16');
    expect(extraModal.style.alignItems).toBe('center');
    expect(extraDialog.style.marginTop).toBe('');
    expect(extraDialog.style.maxHeight).toBe('85vh');
  });

  it('held Liste/Send og Meny opne gjennom alle stega (med toggle-simulering som i felt-layout) og ryddar ved Førre', () => {
    vi.useFakeTimers();
    const adapter = createMockAdapter();
    let openKind = null;
    adapter.openListSheet = ({ forceOpen = true } = {}) => {
      const bd = document.getElementById('felt-sheet-backdrop');
      const sh = document.getElementById('felt-sheet');
      if (openKind === 'list' && !bd.hidden) {
        if (forceOpen) return;
        adapter.closeSheet();
        return;
      }
      openKind = 'list';
      bd.hidden = false;
      sh.classList.remove('is-site', 'is-menu');
      sh.classList.add('is-list');
    };
    adapter.openMenuSheet = ({ forceOpen = true } = {}) => {
      const bd = document.getElementById('felt-sheet-backdrop');
      const sh = document.getElementById('felt-sheet');
      if (openKind === 'menu' && !bd.hidden) {
        if (forceOpen) return;
        adapter.closeSheet();
        return;
      }
      openKind = 'menu';
      bd.hidden = false;
      sh.classList.remove('is-site', 'is-list');
      sh.classList.add('is-menu');
    };
    const origClose = adapter.closeSheet;
    adapter.closeSheet = () => {
      openKind = null;
      origClose();
    };

    startTour({ startAt: 10, adapter }); // 11/16 open-list
    expect(document.getElementById('felt-sheet-backdrop').hidden).toBe(true);

    adapter.openListSheet({ forceOpen: false });
    document.dispatchEvent(new CustomEvent('felt:sheet-opened', { detail: { kind: 'list' } }));
    vi.advanceTimersByTime(150);
    expect(counter()).toBe('12/16');
    expect(document.getElementById('felt-sheet-backdrop').hidden).toBe(false);
    expect(document.getElementById('felt-sheet').classList.contains('is-list')).toBe(true);

    // Gå tilbake til steg 11 -> arket blir lukka og hoppar ikkje tilbake til 12
    clickBtn('prev');
    vi.advanceTimersByTime(200);
    expect(counter()).toBe('11/16');
    expect(document.getElementById('felt-sheet-backdrop').hidden).toBe(true);

    // Opne lista på nytt og gå gjennom 12
    adapter.openListSheet({ forceOpen: false });
    document.dispatchEvent(new CustomEvent('felt:sheet-opened', { detail: { kind: 'list' } }));
    vi.advanceTimersByTime(150);
    expect(counter()).toBe('12/16');

    clickBtn('next');
    expect(counter()).toBe('13/16');

    // Gå til steg 14 (open-menu), opne Meny og gå vidare til 15 og 16
    closeTour();
    startTour({ startAt: 13, adapter });
    expect(counter()).toBe('14/16');
    adapter.openMenuSheet({ forceOpen: false });
    document.dispatchEvent(new CustomEvent('felt:sheet-opened', { detail: { kind: 'menu' } }));
    vi.advanceTimersByTime(150);
    expect(counter()).toBe('15/16');
    expect(document.getElementById('felt-sheet-backdrop').hidden).toBe(false);
    expect(document.getElementById('felt-sheet').classList.contains('is-menu')).toBe(true);

    // Førre til steg 14 lukkar menyarket og blir ståande på 14
    clickBtn('prev');
    vi.advanceTimersByTime(200);
    expect(counter()).toBe('14/16');
    expect(document.getElementById('felt-sheet-backdrop').hidden).toBe(true);

    // Opne meny og gå vidare til 15 og 16
    adapter.openMenuSheet({ forceOpen: false });
    document.dispatchEvent(new CustomEvent('felt:sheet-opened', { detail: { kind: 'menu' } }));
    vi.advanceTimersByTime(150);
    expect(counter()).toBe('15/16');
    clickBtn('next');
    expect(counter()).toBe('16/16');
    expect(document.getElementById('felt-sheet-backdrop').hidden).toBe(false);
    expect(document.getElementById('felt-sheet').classList.contains('is-menu')).toBe(true);
    expect(document.querySelector('.kt-badge').hidden).toBe(true);
  });

  it('steg 12: klipper spotlight mot rulleområdet i arket og klemmer ikkje boksen til 140px ved høgt mål', () => {
    const adapter = createMockAdapter();
    const sheetBody = document.querySelector('#felt-sheet .felt-sheet-body');
    const sendSection = document.querySelector('.section-handlinger');
    sheetBody.style.overflowY = 'auto';
    sheetBody.getBoundingClientRect = () => rect(0, 152, 390, 634);
    // Simuler høg .section-handlinger som stikk over toppen av #felt-sheet-body
    sendSection.getBoundingClientRect = () => rect(12, 80, 366, 620);

    startTour({ startAt: 11, adapter }); // Steg 12 (scroll-send)
    expect(counter()).toBe('12/16');
    expect(document.querySelector('.kt-badge').hidden).toBe(true);

    const card = document.querySelector('.kt-card');
    expect(card.style.maxHeight).not.toBe('140px');
    if (card.style.maxHeight) {
      expect(parseFloat(card.style.maxHeight)).toBeGreaterThanOrEqual(200);
    }

    const ring = document.querySelector('.kt-ring');
    expect(ring).not.toBeNull();
    // Toppen på spotlight-ringen skal vera klippa mot .felt-sheet-body (top >= 152 - HOLE_PAD)
    expect(parseFloat(ring.style.top)).toBeGreaterThanOrEqual(146);
  });

  it('steg 2 og 3: handterer lat-oppretta .species-group-menu med style.display og lukkar rein etter val', () => {
    vi.useFakeTimers();
    const adapter = createMockAdapter();
    document.querySelector('.species-group-menu')?.remove();

    const trigger = document.getElementById('species-group-trigger');
    const lazyTrigger = trigger.cloneNode(true);
    trigger.replaceWith(lazyTrigger);

    let lazyMenu = null;
    lazyTrigger.addEventListener('click', () => {
      if (!lazyMenu) {
        lazyMenu = document.createElement('div');
        lazyMenu.className = 'species-group-menu';
        lazyMenu.style.display = 'none';
        lazyMenu.style.maxHeight = '360px';
        lazyMenu.innerHTML = `
          <div class="species-group-menu-list">
            <a class="species-group-menu-item" data-group-id="8" href="/">🦉 Fuglar</a>
            <a class="species-group-menu-item" data-group-id="1" href="/arter.html">🦌 Pattedyr</a>
          </div>`;
        lazyMenu.getBoundingClientRect = () => rect(180, 44, 200, 140);
        lazyMenu.querySelector('.species-group-menu-list').getBoundingClientRect = () => rect(184, 48, 192, 132);
        lazyMenu.querySelector('.species-group-menu-item[data-group-id="8"]').getBoundingClientRect = () => rect(186, 52, 188, 42);
        document.body.appendChild(lazyMenu);
      }
      lazyMenu.style.display = lazyMenu.style.display === 'none' ? 'block' : 'none';
    });

    startTour({ startAt: 1, adapter }); // Steg 2 (species-group)
    expect(document.querySelector('.kt-body').textContent).toBe(nn['tour.step.species-group.body']);

    lazyTrigger.click();
    vi.advanceTimersByTime(150);
    expect(counter()).toBe('3/16');

    document.dispatchEvent(new CustomEvent('speciesgroup:tour-selected', { detail: { groupId: '8' } }));
    vi.advanceTimersByTime(150);
    expect(counter()).toBe('4/16');
    expect(lazyMenu.style.display).toBe('none');
  });

  it('steg 3 (pick-birds) har allowHoleInteraction, tillèt neste-knapp og går vidare ved direkte trykk på fuglar', () => {
    vi.useFakeTimers();
    const adapter = createMockAdapter();
    const pickBirdsStep = TOUR_STEPS.find((s) => s.id === 'pick-birds');
    expect(pickBirdsStep.force).toBe(false);
    expect(pickBirdsStep.allowHoleInteraction).toBe(true);

    startTour({ startAt: 2, adapter }); // Steg 3
    expect(counter()).toBe('3/16');

    // Neste-knapp er aktiv
    const nextBtn = document.querySelector('[data-kt="next"]');
    expect(nextBtn.disabled).toBe(false);

    // Blocker dekker ikkje heile skjermen fordi holet er ope
    const blockers = document.querySelectorAll('.kt-blocker');
    // Ikkje eitt einaste panel som dekker 0,0,vw,vh
    const fullScreenBlocker = Array.from(blockers).find(
      (b) => b.style.width === `${window.innerWidth}px` && b.style.height === `${window.innerHeight}px`,
    );
    expect(fullScreenBlocker).toBeUndefined();

    // Direkte trykk på fugle-elementet i menyen fører vidare til steg 4
    const birdItem = document.querySelector('.species-group-menu-item[data-group-id="8"]');
    expect(birdItem).toBeTruthy();
    birdItem.click();
    vi.advanceTimersByTime(150);
    expect(counter()).toBe('4/16');
  });

  it('steg 16 (finish) slepper fallande konfetti utan sjeldenheitsbanner når steget dukkar opp', () => {
    vi.useFakeTimers();
    const adapter = createMockAdapter();
    startTour({ startAt: 15, adapter }); // Steg 16
    expect(counter()).toBe('16/16');

    const overlay = document.querySelector('.rarity-celebration');
    expect(overlay).toBeTruthy();
    expect(overlay.querySelectorAll('.rarity-celebration-piece').length).toBeGreaterThan(0);
    expect(document.querySelector('.rarity-celebration-banner')).toBeNull();

    vi.advanceTimersByTime(3100);
    expect(document.querySelector('.rarity-celebration')).toBeNull();
  });
});
