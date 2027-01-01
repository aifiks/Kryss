import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';

const store = {};
vi.stubGlobal('localStorage', {
  getItem: vi.fn((key) => store[key] ?? null),
  setItem: vi.fn((key, value) => { store[key] = String(value); }),
  removeItem: vi.fn((key) => { delete store[key]; }),
});

const loadActivitiesMock = vi.fn();
const loadSpeciesGroupListsMock = vi.fn().mockResolvedValue({ activities: [] });
const fetchAoSitesMock = vi.fn().mockResolvedValue([]);
const ensureAoPrivateSitesMock = vi.fn().mockResolvedValue([]);
const chooseItemMock = vi.fn();

vi.mock('../../public/js/api.js', () => ({
  loadActivities: loadActivitiesMock,
  loadSpeciesGroupLists: loadSpeciesGroupListsMock,
  fetchAoSites: fetchAoSitesMock,
  ensureAoPrivateSites: ensureAoPrivateSitesMock,
}));
vi.mock('../../public/js/species-search.js', () => ({
  chooseItem: chooseItemMock,
}));

const {
  saveActivityPills,
  loadActivityPills,
  saveCurrentPrivatePlace,
  loadCurrentPrivatePlace,
} = await import('../../public/js/storage.js');
const { initFeltLayout, splitPillsIntoBalancedRows, enforceMaxPerRow } = await import('../../public/js/felt-layout.js');

function buildReportDom() {
  document.body.innerHTML = `
    <div class="shell shell-main">
      <div class="card">
        <div class="header-actions"></div>
        <div class="tablet-layout">
          <div class="tablet-input-column">
            <fieldset class="section-lokasjon">
              <input id="place" type="text" value="Svortland-Søri" />
            </fieldset>
            <div id="loc-pinned">
              <span id="loc-pinned-label">Svortland-Søri</span>
              <button type="button" id="loc-pinned-map-btn">🗺️</button>
              <button type="button" id="loc-change-btn">Bytt</button>
            </div>
            <fieldset class="section-observasjon">
              <div id="art-antall-row">
                <div>
                  <div class="input-wrap">
                    <span class="search-icon">🔍</span>
                    <input id="search" type="text" value="" />
                    <button type="button" class="tale-knapp"></button>
                  </div>
                </div>
                <div>
                  <input id="count" type="number" value="1" />
                </div>
              </div>
              <div id="results" class="results"></div>
              <input id="count-estimated" type="checkbox" />
              <input id="count-unknown" type="checkbox" />
              <input id="include-subtaxa" type="checkbox" />
              <select id="age">
                <option value="">Ikkje oppgjeve</option>
                <option value="Adult">Adult</option>
                <option value="Egg">Egg</option>
                <option value="Pulli">Pulli</option>
                <option value="1K">1K</option>
                <option value="1K+">1K+</option>
                <option value="2K">2K</option>
                <option value="2K+">2K+</option>
                <option value="2K-">2K-</option>
                <option value="3K">3K</option>
                <option value="3K+">3K+</option>
                <option value="3K-">3K-</option>
                <option value="4K">4K</option>
                <option value="4K+">4K+</option>
                <option value="4K-">4K-</option>
              </select>
              <select id="gender">
                <option value="">Ikkje oppgjeve</option>
                <option value="Hann">Hann</option>
                <option value="Hunn">Hunn</option>
                <option value="Hunnfarget">Hofarga</option>
                <option value="I par">I par</option>
              </select>
              <select id="activity" disabled>
                <option value="23" data-canonical-label="Stasjonær">Stasjonær</option>
                <option value="24" data-canonical-label="Rastende">Rastande</option>
                <option value="25" data-canonical-label="Overflygende">Overflygande</option>
                <option value="26" data-canonical-label="Næringssøkende">Næringssøkjande</option>
                <option value="27" data-canonical-label="Syngende">Syngjande</option>
                <option value="28" data-canonical-label="Hekkende">Hekkande</option>
              </select>
              <button type="button" id="activity-submit" disabled></button>
              <button type="button" id="extra-fields-open-btn"></button>
              <button type="button" id="medobs-open-btn"></button>
            </fieldset>
          </div>
          <div class="tablet-list-column">
            <fieldset class="section-liste">
              <legend>③ Lista di</legend>
              <div id="obs-list"></div>
            </fieldset>
            <fieldset class="section-handlinger">
              <button type="button" id="ao-direct-btn">Send</button>
            </fieldset>
            <div class="clear-wrap">
              <button type="button" id="clear-btn">Tøm</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;

  return {
    placeInput: document.getElementById('place'),
    input: document.getElementById('search'),
    countInput: document.getElementById('count'),
    countEstimatedCheckbox: document.getElementById('count-estimated'),
    countUnknownCheckbox: document.getElementById('count-unknown'),
    ageSelect: document.getElementById('age'),
    genderSelect: document.getElementById('gender'),
    activitySelect: document.getElementById('activity'),
    activitySubmitBtn: document.getElementById('activity-submit'),
    obsListEl: document.getElementById('obs-list'),
  };
}

describe('felt-layout (tommelførst rapporteringslayout)', () => {
  beforeEach(() => {
    for (const k of Object.keys(store)) delete store[k];
    document.body.className = '';
    delete document.body.dataset.hand;
    document.body.innerHTML = '';
    vi.clearAllMocks();
  });

  it('aktiveres ikke når body ikke har layout-tommel-klassen (standard layout)', () => {
    const dom = buildReportDom();
    const res = initFeltLayout({ observations: [], selectedSpecies: null }, dom, {});
    expect(res).toBeNull();
    expect(document.getElementById('felt-bottom-nav')).toBeNull();
  });

  it('har tilbake Underartar-valget (av som standard), Fleire felt-knapp, Medobs nest nederst og kort Meny-fane', () => {
    document.body.classList.add('layout-tommel', 'page-report');
    const dom = buildReportDom();

    initFeltLayout({ observations: [], selectedSpecies: null }, dom, {});

    // «ua.»-knappen ligg i skrivefeltet rett til venstre for mikrofonen og slår av/på #include-subtaxa
    const subtaxaCb = document.getElementById('include-subtaxa');
    const subtaxaBtn = document.getElementById('felt-btn-subtaxa');
    const searchWrap = document.querySelector('#art-antall-row .input-wrap');
    const taleBtn = searchWrap.querySelector('.tale-knapp');
    expect(subtaxaCb.checked).toBe(false);
    expect(subtaxaBtn).not.toBeNull();
    expect(subtaxaBtn.textContent).toBe('ua.');
    expect(subtaxaBtn.parentElement).toBe(searchWrap);
    expect(subtaxaBtn.nextElementSibling).toBe(taleBtn);
    subtaxaBtn.click();
    expect(subtaxaCb.checked).toBe(true);
    expect(subtaxaBtn.classList.contains('has-value')).toBe(true);
    expect(subtaxaBtn.getAttribute('aria-pressed')).toBe('true');

    // Lokalitet og minikart er slått sammen i ett felles kort uten mellomrom
    const locMapCard = document.getElementById('felt-location-map-card');
    expect(locMapCard).not.toBeNull();
    expect(document.getElementById('loc-pinned').parentElement).toBe(locMapCard);
    expect(document.getElementById('felt-mini-map-card').parentElement).toBe(locMapCard);

    // Emoji-ikon i kartknapp og søkefelt er byttet ut med ensfarga SVG-ikon
    expect(document.querySelector('#loc-pinned-map-btn svg')).not.toBeNull();
    expect(document.querySelector('#art-antall-row .search-icon svg')).not.toBeNull();

    // Detaljar (nynorsk standardspråk, uten pil) øverst med 4 symboler (fotoapparat, snakkeboble, øye med strek, checkbox) under og aktiv indikator, samt kort «Meny» på bunnlinja som ligger direkte i body
    expect(document.getElementById('felt-extra-title').textContent).toBe('Detaljar');
    const extraIcons = Array.from(document.querySelectorAll('#felt-extra-sub .felt-extra-icon'));
    expect(extraIcons.map((el) => el.dataset.extraIcon)).toEqual(['photo', 'comment', 'hide', 'checks']);
    expect(extraIcons.every((el) => el.querySelector('svg') !== null)).toBe(true);
    expect(document.getElementById('felt-extra-badge').hidden).toBe(true);
    const nav = document.getElementById('felt-bottom-nav');
    expect(nav.parentElement).toBe(document.body);
    expect(nav.querySelector('[data-felt-nav-label="menu"]').textContent).toBe('Meny');

    // Flere aktiviteter er over Medobs-knappen i venstre aktivitetsfelt (dynamisk bredde ved siden av pillene)
    const leftActBtns = Array.from(document.querySelectorAll('#felt-activity-left > .felt-rail-btn'));
    expect(leftActBtns.map((b) => b.id)).toEqual(['felt-act-more', 'felt-btn-medobs']);

    // Antallspiller har 5, 4, 3, 2 med 2 nærast høgre skjermkant (standard er 1)
    const countPresets = Array.from(document.querySelectorAll('[data-felt-count]')).map((b) => b.dataset.feltCount);
    expect(countPresets).toEqual(['5', '4', '3', '2']);
    expect(document.getElementById('felt-count-val').textContent).toBe('1');
  });

  it('fordeler aktivitetspiller likt på rader, og legger flest/bredest på nederste linje ved ulike antall', () => {
    const mk = (n, isShort = true) =>
      Array.from({ length: n }, (_, i) => ({ display: isShort ? `P${i}` : `Aktivitet ${i}`, isShort }));

    // 5 korte piller -> 2 på øverste, 3 på nederste
    expect(splitPillsIntoBalancedRows(mk(5, true)).map((r) => r.length)).toEqual([2, 3]);
    // 6 korte piller -> 3 + 3 (like mange)
    expect(splitPillsIntoBalancedRows(mk(6, true)).map((r) => r.length)).toEqual([3, 3]);
    // 7 korte piller -> 3 + 4 (flest nederst)
    expect(splitPillsIntoBalancedRows(mk(7, true)).map((r) => r.length)).toEqual([3, 4]);
    // 8 korte piller -> 4 + 4 (like mange)
    expect(splitPillsIntoBalancedRows(mk(8, true)).map((r) => r.length)).toEqual([4, 4]);
    // 3 lange piller -> 1 øverst, 2 nederst
    expect(splitPillsIntoBalancedRows(mk(3, false)).map((r) => r.length)).toEqual([1, 2]);

    // 4 smale piller + 3 bredere piller -> de 4 øverst og de 3 bredere nederst
    const fireSmaleTreBrede = [
      { display: 'S' },
      { display: 'R' },
      { display: 'O' },
      { display: 'N' },
      { display: 'Syngjande' },
      { display: 'Rastande' },
      { display: 'Hekkande' },
    ];
    const rader1 = splitPillsIntoBalancedRows(fireSmaleTreBrede);
    expect(rader1.map((r) => r.length)).toEqual([4, 3]);
    expect(rader1[0].map((it) => it.display)).toEqual(['S', 'R', 'O', 'N']);
    expect(rader1[1].map((it) => it.display)).toEqual(['Syngjande', 'Rastande', 'Hekkande']);

    // Samme resultat når de 3 bredere står først i lista: de 4 smale over, de 3 brede nederst
    const treBredeFireSmale = [
      { display: 'Syngjande' },
      { display: 'Rastande' },
      { display: 'Hekkande' },
      { display: 'S' },
      { display: 'R' },
      { display: 'O' },
      { display: 'N' },
    ];
    const rader2 = splitPillsIntoBalancedRows(treBredeFireSmale);
    expect(rader2.map((r) => r.length)).toEqual([4, 3]);
    expect(rader2[0].map((it) => it.display)).toEqual(['S', 'R', 'O', 'N']);
    expect(rader2[1].map((it) => it.display)).toEqual(['Syngjande', 'Rastande', 'Hekkande']);
  });

  it('støtter dra-og-slepp-sortering av aktivitetspiller og lagrer ny rekkefølge', () => {
    document.body.classList.add('layout-tommel', 'page-report');
    saveActivityPills(
      [
        { value: '23', label: 'Stasjonær', short: 'S' },
        { value: '24', label: 'Rastende', short: 'R' },
        { value: '25', label: 'Overflygende', short: 'O' },
        { value: '26', label: 'Næringssøkende', short: 'N' },
        { value: '27', label: 'Syngende', short: 'Sy' },
      ],
      '8'
    );
    const dom = buildReportDom();
    const doCommit = vi.fn();
    const state = {
      observations: [],
      selectedSpecies: { taxonName: 'Kjøttmeis', nynorsk: 'kjøtmeis' },
      selectedSpeciesGroup: '8',
    };

    initFeltLayout(state, dom, { doCommit });

    // 5 korte piller rendres som 2 rader: 2 øverst og 3 nederst
    const rows = document.querySelectorAll('#felt-activity-grid .felt-activity-row');
    expect(rows.length).toBe(2);
    expect(rows[0].querySelectorAll('.felt-act-btn').length).toBe(2);
    expect(rows[1].querySelectorAll('.felt-act-btn').length).toBe(3);

    // Simuler HTML5 dra-og-slepp fra indeks 0 (S) til indeks 2 (O)
    const pills = document.querySelectorAll('#felt-activity-grid .felt-act-btn');
    pills[0].dispatchEvent(new Event('dragstart', { bubbles: true }));
    pills[2].dispatchEvent(new Event('dragover', { bubbles: true, cancelable: true }));
    pills[2].dispatchEvent(new Event('drop', { bubbles: true, cancelable: true }));

    // Rekkefølgen er oppdatert i storage og ingen utilsiktet registrering skjedde
    expect(doCommit).not.toHaveBeenCalled();
    const saved = loadActivityPills('8');
    expect(saved.map((p) => p.short)).toEqual(['R', 'O', 'S', 'N', 'Sy']);
  });

  it('viser eget justerbart tommeltastatur kun ved aktivt trykk i artsfeltet, skriver og velger beste treff på Neste', () => {
    document.body.classList.add('layout-tommel', 'page-report');
    const dom = buildReportDom();
    const state = {
      observations: [],
      selectedSpecies: null,
      currentResults: [{ taxonName: 'Gråmåke', nynorsk: 'gråmåse' }],
      activeIndex: 0,
    };
    const inputListener = vi.fn();
    dom.input.addEventListener('input', inputListener);

    initFeltLayout(state, dom, {});

    // Skjult ved oppstart (også uten å reagere på programmatisk focus())
    const kbWrap = document.getElementById('felt-thumb-kb');
    expect(kbWrap.hidden).toBe(true);
    expect(dom.input.getAttribute('inputmode')).toBe('none');
    expect(dom.input.getAttribute('virtualkeyboardpolicy')).toBe('manual');
    expect(dom.input.readOnly).toBe(true);
    dom.input.focus();
    expect(document.activeElement).not.toBe(dom.input);
    expect(document.body.classList.contains('felt-kb-open')).toBe(false);

    // Åpnes ved eksplisitt brukertrykk på søkefeltet uten å gi fokus til feltet (hindrer OS-tastatur)
    dom.input.click();
    expect(document.activeElement).not.toBe(dom.input);
    expect(kbWrap.hidden).toBe(false);
    expect(document.body.classList.contains('felt-kb-open')).toBe(true);
    expect(document.body.classList.contains('felt-thumb-kb-open')).toBe(true);

    // Trykk bokstaver og slett
    kbWrap.querySelector('[data-kb-key="g"]').click();
    kbWrap.querySelector('[data-kb-key="r"]').click();
    kbWrap.querySelector('[data-kb-key="å"]').click();
    expect(dom.input.value).toBe('grå');
    expect(inputListener).toHaveBeenCalledTimes(3);

    kbWrap.querySelector('[data-kb-key="BACKSPACE"]').click();
    expect(dom.input.value).toBe('gr');

    // Juster bredde og høyde, og sjekk at størrelsen lagres + oppdaterer --felt-kb-h på seksjonen
    kbWrap.querySelector('[data-kb-dw="6"]').click();
    kbWrap.querySelector('[data-kb-dh="18"]').click();
    const savedSize = JSON.parse(store['ao_thumb_kb_size_v1']);
    expect(savedSize.widthPct).toBe(86);
    expect(savedSize.heightPx).toBe(232);
    expect(document.querySelector('.section-observasjon').style.getPropertyValue('--felt-kb-h')).toBe('232px');

    // Trykk Neste/Lat att -> velger beste treff og lukker tastaturet så bunnmenyen kommer tilbake
    const enterBtn = kbWrap.querySelector('#felt-kb-enter-btn');
    expect(enterBtn.textContent).toBe('Neste/Lat att');
    enterBtn.click();
    expect(chooseItemMock).toHaveBeenCalledTimes(1);
    expect(kbWrap.hidden).toBe(true);
    expect(document.body.classList.contains('felt-kb-open')).toBe(false);
  });

  it('viser ALLE aktiviteter i Flere …-arket (høyt ark uten kutting)', async () => {
    document.body.classList.add('layout-tommel', 'page-report');
    const dom = buildReportDom();
    const doCommit = vi.fn();
    const state = {
      observations: [],
      selectedSpecies: { taxonName: 'Gråmåke', nynorsk: 'gråmåse' },
    };
    initFeltLayout(state, dom, { doCommit });

    document.getElementById('felt-act-more').click();
    await Promise.resolve();

    const sheet = document.querySelector('.felt-sheet');
    expect(sheet.classList.contains('is-tall')).toBe(true);
    const items = document.querySelectorAll('#felt-all-activities-list .felt-option-btn');
    expect(items.length).toBe(dom.activitySelect.options.length);

    // Trykk på siste aktivitet registrerer direkte
    items[items.length - 1].click();
    expect(dom.activitySelect.value).toBe('28');
    expect(doCommit).toHaveBeenCalledTimes(1);
  });

  it('laster full aktivitetsliste via loadActivities dersom #activity bare har plassholdervalg', async () => {
    document.body.classList.add('layout-tommel', 'page-report');
    const dom = buildReportDom();
    dom.activitySelect.innerHTML = '<option value="">Velg</option>';
    loadActivitiesMock.mockResolvedValueOnce([
      { value: '23', label: 'Stasjonær' },
      { value: '24', label: 'Rastende' },
      { value: '29', label: 'Spillende' },
    ]);
    const state = {
      observations: [],
      selectedSpecies: { taxonName: 'Gråmåke', nynorsk: 'gråmåse' },
    };
    initFeltLayout(state, dom, {});

    document.getElementById('felt-act-more').click();
    await vi.waitFor(() => {
      expect(document.querySelectorAll('#felt-all-activities-list .felt-option-btn').length).toBe(4);
    });
    expect(loadActivitiesMock).toHaveBeenCalledTimes(1);
  });

  it('viser tydelige overskrifter for Antal og Aktivitet og oppdaterer ekte #count og ca.', () => {
    document.body.classList.add('layout-tommel', 'page-report');
    const dom = buildReportDom();
    const state = { observations: [], selectedSpecies: { taxonName: 'Gråmåke', nynorsk: 'gråmåse' } };
    const inputListener = vi.fn();
    const estListener = vi.fn();
    dom.countInput.addEventListener('input', inputListener);
    dom.countEstimatedCheckbox.addEventListener('change', estListener);

    initFeltLayout(state, dom, {});

    expect(document.getElementById('felt-count-title').textContent).toBeTruthy();
    expect(document.getElementById('felt-activity-title').textContent).toBe('Aktivitet');

    document.querySelector('[data-felt-count="5"]').click();
    expect(dom.countInput.value).toBe('5');
    expect(document.getElementById('felt-count-val').textContent).toBe('5');
    expect(inputListener).toHaveBeenCalledTimes(1);

    document.querySelector('[data-felt-delta="1"]').click();
    expect(dom.countInput.value).toBe('6');

    document.querySelector('[data-felt-delta="-1"]').click();
    expect(dom.countInput.value).toBe('5');

    const caBtn = document.getElementById('felt-btn-ca');
    caBtn.click();
    expect(dom.countEstimatedCheckbox.checked).toBe(true);
    expect(estListener).toHaveBeenCalledTimes(1);
    expect(document.getElementById('felt-count-val').textContent).toBe('~5');
  });

  it('veksler mellom høyre og venstre tommelgrep og lagrer i localStorage', () => {
    document.body.classList.add('layout-tommel', 'page-report');
    const dom = buildReportDom();
    initFeltLayout({ observations: [], selectedSpecies: null }, dom, {});

    const handBtn = document.getElementById('felt-hand-btn');
    expect(document.body.dataset.hand).toBe('right');
    expect(handBtn.textContent).toBe('H');

    handBtn.click();
    expect(document.body.dataset.hand).toBe('left');
    expect(handBtn.textContent).toBe('V');
    expect(store['ao_hand_v1']).toBe('left');
  });

  it('viser sidescrollbar aldersrad utan pil (Egg, Pulli til venstre; 1K, 2K, 2K+, ad. som standard; 1K+, 2K-, 3K-, 3K, 3K+, 4K-, 4K, 4K+ til høgre) og kjønnsikon', () => {
    document.body.classList.add('layout-tommel', 'page-report');
    const dom = buildReportDom();
    const state = { observations: [], selectedSpecies: { taxonName: 'Gråmåke', nynorsk: 'gråmåse' } };
    initFeltLayout(state, dom, {});

    expect(document.getElementById('felt-btn-gender')).toBeNull();
    expect(document.getElementById('felt-btn-age')).toBeNull();

    const ageScroll = document.getElementById('felt-age-scroll');
    expect(ageScroll).not.toBeNull();
    expect(ageScroll.dataset.dragScrollInit).toBe('true');
    expect(ageScroll.dataset.rullehintInit).toBe('true');

    const agePills = Array.from(ageScroll.querySelectorAll('[data-felt-age]'));
    expect(agePills.map((b) => b.textContent)).toEqual([
      'Egg', 'Pulli', '1K', '2K', '2K+', 'ad.', '1K+', '2K-', '3K-', '3K', '3K+', '4K-', '4K', '4K+',
    ]);
    expect(agePills.map((b) => b.dataset.feltAge)).toEqual([
      'Egg', 'Pulli', '1K', '2K', '2K+', 'Adult', '1K+', '2K-', '3K-', '3K', '3K+', '4K-', '4K', '4K+',
    ]);

    const adultBtn = ageScroll.querySelector('[data-felt-age="Adult"]');
    adultBtn.click();
    expect(dom.ageSelect.value).toBe('Adult');
    // Trykk igjen fjerner valget
    adultBtn.click();
    expect(dom.ageSelect.value).toBe('');

    const genderPills = Array.from(document.querySelectorAll('#felt-attr-row [data-felt-gender]'));
    expect(genderPills.map((b) => b.dataset.feltGender)).toEqual(['Hann', 'Hunn', 'Hunnfarget', 'I par']);
    expect(genderPills.map((b) => b.textContent)).toEqual(['♂\uFE0E', '♀\uFE0E', '♀\uFE0Ef', '♂\uFE0E♀\uFE0E']);
    expect(genderPills.every((b) => b.querySelector('svg.felt-gender-svg') !== null)).toBe(true);
    expect(genderPills[2].querySelector('.felt-gender-f')?.textContent).toBe('f');
    genderPills[2].click();
    expect(dom.genderSelect.value).toBe('Hunnfarget');
    genderPills[2].click();
    expect(dom.genderSelect.value).toBe('');
  });

  it('set diffuse kantovergangar på aldersrada og rullar tilbake til 1K..ad. ved ny art og etter registrering', () => {
    vi.useFakeTimers();
    const origRaf = globalThis.requestAnimationFrame;
    const origCaf = globalThis.cancelAnimationFrame;
    let rafId = 0;
    globalThis.requestAnimationFrame = (fn) => {
      rafId += 1;
      const id = rafId;
      setTimeout(() => fn(performance.now()), 16);
      return id;
    };
    globalThis.cancelAnimationFrame = () => {};

    try {
      document.body.classList.add('layout-tommel', 'page-report');
      const dom = buildReportDom();
      const state = { observations: [], selectedSpecies: null };
      const ctrl = initFeltLayout(state, dom, {});
      const ageScroll = document.getElementById('felt-age-scroll');

      // Simuler ekte bredde og offsetLeft på aldersknappane (4 synlege av 14)
      Object.defineProperty(ageScroll, 'clientWidth', { configurable: true, value: 160 });
      Object.defineProperty(ageScroll, 'scrollWidth', { configurable: true, value: 560 });
      const btn1K = ageScroll.querySelector('[data-felt-age="1K"]');
      const btnAdult = ageScroll.querySelector('[data-felt-age="Adult"]');
      Object.defineProperty(btn1K, 'offsetLeft', { configurable: true, value: 80 });
      Object.defineProperty(btnAdult, 'offsetLeft', { configurable: true, value: 202 });
      Object.defineProperty(btnAdult, 'offsetWidth', { configurable: true, value: 38 });

      // Oppdater ved oppstart -> landar rett på 1K..ad. med fade på begge sider
      ctrl.syncAll();
      vi.advanceTimersByTime(20);
      expect(ageScroll.scrollLeft).toBe(80);
      expect(ageScroll.hasAttribute('data-mer-venstre')).toBe(true);
      expect(ageScroll.hasAttribute('data-mer-hoyre')).toBe(true);

      // Velg ein ny art -> startar frå 2K- (160), glir mjukt til Egg (0) og tilbake til 1K til venstre (80) over 1,5 s
      state.selectedSpecies = { taxonName: 'Gråmåke', nynorsk: 'gråmåse' };
      ctrl.syncAll();
      expect(ageScroll.scrollLeft).toBe(160);

      vi.advanceTimersByTime(1040);
      expect(ageScroll.scrollLeft).toBeLessThan(15);
      expect(ageScroll.hasAttribute('data-mer-hoyre')).toBe(true);

      vi.advanceTimersByTime(560);
      expect(ageScroll.scrollLeft).toBe(80);
      expect(ageScroll.hasAttribute('data-mer-venstre')).toBe(true);
      expect(ageScroll.hasAttribute('data-mer-hoyre')).toBe(true);

      // Rull bort til 3K og registrer ein observasjon -> skal rulla mjukt tilbake til 1K..ad. over 1,5 s
      ageScroll.scrollLeft = 240;
      dom.ageSelect.value = '';
      document.dispatchEvent(new CustomEvent('obs:extra-felt-nullstilt'));
      vi.advanceTimersByTime(1600);
      expect(ageScroll.scrollLeft).toBe(80);

      // Mobilflyt: tastatur er ope (cockpit er display:none -> bredde 0) når ny art blir valt.
      // Animasjonen skal ikkje bli slukt i skjul, men køyra 1,5 s frå 2K- (160) via Egg (0) til 1K (80) når tastaturet lukkast.
      ctrl.openThumbKeyboard();
      Object.defineProperty(ageScroll, 'clientWidth', { configurable: true, value: 0 });
      Object.defineProperty(ageScroll, 'scrollWidth', { configurable: true, value: 0 });
      Object.defineProperty(btn1K, 'offsetLeft', { configurable: true, value: 0 });
      state.selectedSpecies = { taxonName: 'Sildemåke', nynorsk: 'sildemåse' };
      ctrl.syncAll();
      vi.advanceTimersByTime(200);

      // Tastaturet lukkast -> cockpit blir synleg att
      Object.defineProperty(ageScroll, 'clientWidth', { configurable: true, value: 160 });
      Object.defineProperty(ageScroll, 'scrollWidth', { configurable: true, value: 560 });
      Object.defineProperty(btn1K, 'offsetLeft', { configurable: true, value: 80 });
      ctrl.closeKeyboard();
      expect(ageScroll.scrollLeft).toBe(160);

      vi.advanceTimersByTime(1040);
      expect(ageScroll.scrollLeft).toBeLessThan(15);

      vi.advanceTimersByTime(560);
      expect(ageScroll.scrollLeft).toBe(80);
    } finally {
      globalThis.requestAnimationFrame = origRaf;
      globalThis.cancelAnimationFrame = origCaf;
      vi.useRealTimers();
    }
  });

  it('viser både Lista di og Send inn under lista i Lista-arket, plasserer Ferdig sticky nederst og støtter dra-ned og trykk utenfor for å lukke', () => {
    document.body.classList.add('layout-tommel', 'page-report');
    const dom = buildReportDom();
    const expandLocation = vi.fn();
    initFeltLayout({ observations: [{ id: 1 }], selectedSpecies: null }, dom, { expandLocation });

    const locSection = document.querySelector('.section-lokasjon');
    const listSection = document.querySelector('.section-liste');
    const sendSection = document.querySelector('.section-handlinger');
    const locPinned = document.getElementById('loc-pinned');
    const origLocParent = locSection.parentElement;
    const origListParent = listSection.parentElement;
    const origSendParent = sendSection.parentElement;
    const sheetBackdrop = document.getElementById('felt-sheet-backdrop');
    const sheetEl = sheetBackdrop.querySelector('.felt-sheet');
    const sheetHeader = sheetBackdrop.querySelector('.felt-sheet-header');
    const sheetHandle = sheetBackdrop.querySelector('.felt-sheet-handle');
    const sheetBody = document.getElementById('felt-sheet-body');
    const sheetFooter = document.getElementById('felt-sheet-footer');
    const sheetClose = document.getElementById('felt-sheet-close');

    document.getElementById('loc-change-btn').click();
    expect(locSection.parentElement).toBe(sheetBody);
    expect(sheetEl.classList.contains('is-site')).toBe(true);
    expect(sheetClose.parentElement).toBe(sheetFooter);
    expect(sheetFooter.hidden).toBe(false);
    expect(expandLocation).toHaveBeenCalledTimes(1);

    document.querySelector('[data-felt-nav="list"]').click();
    expect(locSection.parentElement).toBe(origLocParent);
    expect(listSection.parentElement).toBe(sheetBody);
    expect(sendSection.parentElement).toBe(sheetBody);
    expect(locPinned.parentElement).not.toBe(sheetBody);
    expect(sheetEl.classList.contains('is-list')).toBe(true);
    expect(sheetClose.parentElement).toBe(sheetFooter);
    expect(sheetFooter.hidden).toBe(false);

    sheetClose.click();
    expect(sheetBackdrop.hidden).toBe(true);
    expect(sheetClose.parentElement).toBe(sheetHeader);
    expect(sheetFooter.hidden).toBe(true);
    expect(listSection.parentElement).toBe(origListParent);
    expect(sendSection.parentElement).toBe(origSendParent);

    // Trykk utenfor kortet (på bakgrunnen) lukker arket
    document.querySelector('[data-felt-nav="list"]').click();
    expect(sheetBackdrop.hidden).toBe(false);
    sheetBackdrop.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(sheetBackdrop.hidden).toBe(true);

    // Dra ned på arket (håndtak / topp) lukker arket og nullstiller transform
    document.querySelector('[data-felt-nav="list"]').click();
    expect(sheetBackdrop.hidden).toBe(false);
    const makePointer = (type, clientY) => {
      const ev = new Event(type, { bubbles: true, cancelable: true });
      ev.clientX = 120;
      ev.clientY = clientY;
      ev.button = 0;
      ev.pointerId = 1;
      ev.pointerType = 'mouse';
      return ev;
    };
    sheetHandle.dispatchEvent(makePointer('pointerdown', 100));
    window.dispatchEvent(makePointer('pointermove', 200));
    expect(sheetEl.style.transform).toBe('translateY(100px)');
    window.dispatchEvent(makePointer('pointerup', 200));
    expect(sheetBackdrop.hidden).toBe(true);
    expect(sheetEl.style.transform).toBe('');
  });

  it('skjuler tastatur-tilstand ryddig ved trykk på skjul-tastatur-knappen', () => {
    document.body.classList.add('layout-tommel', 'page-report', 'felt-kb-open');
    const dom = buildReportDom();
    initFeltLayout({ observations: [], selectedSpecies: null }, dom, {});

    dom.input.click();
    expect(document.body.classList.contains('felt-kb-open')).toBe(true);

    document.getElementById('felt-kb-hide-btn').click();
    expect(document.body.classList.contains('felt-kb-open')).toBe(false);
    expect(document.getElementById('felt-thumb-kb').hidden).toBe(true);
  });

  it('lukkar tastaturet og avbryt hendinga ved felt:lukk-tastatur (Android-tilbakeknapp)', () => {
    document.body.classList.add('layout-tommel', 'page-report');
    const dom = buildReportDom();
    initFeltLayout({ observations: [], selectedSpecies: null }, dom, {});

    // Med lukka tastatur blir hendinga ikkje avbroten
    const evClosed = new CustomEvent('felt:lukk-tastatur', { cancelable: true });
    document.dispatchEvent(evClosed);
    expect(evClosed.defaultPrevented).toBe(false);

    // Med ope tommeltastatur blir tastaturet lukka og hendinga avbroten
    dom.input.click();
    expect(document.body.classList.contains('felt-kb-open')).toBe(true);
    expect(document.getElementById('felt-thumb-kb').hidden).toBe(false);

    const evOpen = new CustomEvent('felt:lukk-tastatur', { cancelable: true });
    document.dispatchEvent(evOpen);
    expect(evOpen.defaultPrevented).toBe(true);
    expect(document.body.classList.contains('felt-kb-open')).toBe(false);
    expect(document.body.classList.contains('felt-thumb-kb-open')).toBe(false);
    expect(document.getElementById('felt-thumb-kb').hidden).toBe(true);
  });

  it('har alle 29 norske bokstaver og kan veksle til OS-tastatur og tilbake til tommeltastatur', () => {
    document.body.classList.add('layout-tommel', 'page-report');
    const dom = buildReportDom();
    initFeltLayout({ observations: [], selectedSpecies: null }, dom, {});

    const kbWrap = document.getElementById('felt-thumb-kb');
    const keys = Array.from(kbWrap.querySelectorAll('[data-kb-key]'))
      .map((el) => el.dataset.kbKey)
      .filter((k) => k.length === 1 && k !== ' ');
    const alleNorske = 'abcdefghijklmnopqrstuvwxyzæøå'.split('');
    expect(keys.length).toBe(29);
    for (const ch of alleNorske) {
      expect(keys).toContain(ch);
    }

    // Bytt til OS-tastatur (tastaturemoji i stedet for «OS») -> tilbake-knappen i søkefeltet blir synlig
    const toThumbBtn = document.getElementById('felt-kb-to-thumb-btn');
    const osBtn = kbWrap.querySelector('#felt-kb-os-btn');
    expect(osBtn.textContent).toBe('⌨️');
    expect(toThumbBtn.hidden).toBe(true);
    dom.input.click();
    osBtn.click();
    expect(dom.input.readOnly).toBe(false);
    expect(dom.input.getAttribute('inputmode')).toBe('text');
    expect(toThumbBtn.hidden).toBe(false);

    // Trykk på tilbake-knappen -> bytter rett tilbake til tommeltastatur og åpner det
    toThumbBtn.click();
    expect(dom.input.readOnly).toBe(true);
    expect(dom.input.getAttribute('inputmode')).toBe('none');
    expect(toThumbBtn.hidden).toBe(true);
    expect(kbWrap.hidden).toBe(false);
    expect(document.body.classList.contains('felt-thumb-kb-open')).toBe(true);
  });

  it('aktiverer tommeltastatur automatisk etter valg av lokalitet, uten språkknapp i header og med ristende dra-og-slepp', () => {
    vi.useFakeTimers();
    try {
      document.body.classList.add('layout-tommel', 'page-report');
      const dom = buildReportDom();
      initFeltLayout({ observations: [], selectedSpecies: null }, dom, {});

      // Modusskifte- og språkknapp er fjerna frå topplinja
      expect(document.getElementById('felt-layout-btn')).toBeNull();
      expect(document.getElementById('felt-lang-btn')).toBeNull();
      expect(document.querySelector('.felt-search-caret')).not.toBeNull();

      // Velg lokalitet -> lukker lokalitetsarket og åpner tommeltastaturet automatisk
      document.getElementById('loc-change-btn').click();
      expect(document.getElementById('felt-sheet-backdrop').hidden).toBe(false);
      document.dispatchEvent(new CustomEvent('lokalitet:valgt'));
      expect(document.getElementById('felt-sheet-backdrop').hidden).toBe(true);
      expect(document.getElementById('felt-thumb-kb').hidden).toBe(false);
      expect(document.body.classList.contains('felt-thumb-kb-open')).toBe(true);

      // Langt trykk på aktivitetspill -> vibrerer kort + ristende redigeringsmodus + løftet flytende kopi
      const vibrateMock = vi.fn();
      Object.defineProperty(navigator, 'vibrate', { value: vibrateMock, configurable: true });
      const grid = document.getElementById('felt-activity-grid');
      const pills = grid.querySelectorAll('.felt-act-btn');
      const firstPill = pills[0];
      const secondPill = pills[1];
      firstPill.getBoundingClientRect = () => ({ left: 10, right: 60, top: 10, bottom: 50, width: 50, height: 40 });
      secondPill.getBoundingClientRect = () => ({ left: 70, right: 120, top: 10, bottom: 50, width: 50, height: 40 });

      const downEv = new Event('pointerdown', { bubbles: true });
      downEv.clientX = 25;
      downEv.clientY = 25;
      downEv.pointerId = 1;
      firstPill.dispatchEvent(downEv);
      vi.advanceTimersByTime(460);
      expect(vibrateMock).toHaveBeenCalledWith(65);
      expect(grid.classList.contains('is-reordering')).toBe(true);
      expect(document.querySelector('.activity-pill-floating')).not.toBeNull();

      // Slipp utan flytting og trykk Escape -> avslutter omsorteringsmodus
      grid.dispatchEvent(new Event('pointerup', { bubbles: true }));
      expect(document.querySelector('.activity-pill-floating')).toBeNull();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(grid.classList.contains('is-reordering')).toBe(false);

      // Langt trykk + dra pille til ny plass -> lagrer og går automatisk ut av flyttemodus
      const down2 = new Event('pointerdown', { bubbles: true });
      down2.clientX = 25;
      down2.clientY = 25;
      down2.pointerId = 2;
      grid.querySelectorAll('.felt-act-btn')[0].dispatchEvent(down2);
      vi.advanceTimersByTime(460);
      expect(grid.classList.contains('is-reordering')).toBe(true);

      const moveEv = new Event('pointermove', { bubbles: true, cancelable: true });
      moveEv.clientX = 90;
      moveEv.clientY = 25;
      moveEv.pointerId = 2;
      grid.dispatchEvent(moveEv);
      grid.dispatchEvent(new Event('pointerup', { bubbles: true }));
      expect(grid.classList.contains('is-reordering')).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('har proprietært tommeltastatur som standard på Android, iPadOS og iOS selv etter gammel off-verdi', () => {
    store['ao_thumb_kb_v1'] = 'off';
    document.body.classList.add('layout-tommel', 'page-report');
    const dom = buildReportDom();
    initFeltLayout({ observations: [], selectedSpecies: null }, dom, {});

    expect(dom.input.readOnly).toBe(true);
    expect(dom.input.getAttribute('inputmode')).toBe('none');
    expect(document.getElementById('felt-kb-to-thumb-btn').hidden).toBe(true);
    dom.input.click();
    expect(document.getElementById('felt-thumb-kb').hidden).toBe(false);
  });

  it('åpner tommeltastaturet automatisk ved retur fra kartet (autoOpenSearch: true)', () => {
    document.body.classList.add('layout-tommel', 'page-report');
    const dom = buildReportDom();
    initFeltLayout({ observations: [], selectedSpecies: null }, dom, {}, { autoOpenSearch: true });

    expect(document.getElementById('felt-thumb-kb').hidden).toBe(false);
    expect(document.body.classList.contains('felt-thumb-kb-open')).toBe(true);
  });

  it('åpner tommeltastaturet automatisk etter registrering med aktivitet og skjuler markør når art er markert', () => {
    document.body.classList.add('layout-tommel', 'page-report');
    const dom = buildReportDom();
    dom.input.value = 'Gråmåse';
    dom.input.classList.add('species-selected');
    const state = {
      observations: [],
      selectedSpecies: { taxonName: 'Gråmåke', nynorsk: 'gråmåse' },
    };
    const doCommit = vi.fn(() => {
      dom.input.dataset.pendingClear = 'true';
    });
    initFeltLayout(state, dom, { doCommit });

    const caret = document.querySelector('.felt-search-caret');
    expect(caret.hidden).toBe(true);

    // Registrer via aktivitetspill -> tommeltastatur åpnes automatisk, markør fortsatt skjult
    const actBtn = document.querySelector('#felt-activity-grid .felt-act-btn');
    actBtn.click();
    expect(doCommit).toHaveBeenCalledTimes(1);
    expect(document.getElementById('felt-thumb-kb').hidden).toBe(false);
    expect(document.body.classList.contains('felt-thumb-kb-open')).toBe(true);
    expect(caret.hidden).toBe(true);
    expect(dom.input.classList.contains('is-marked')).toBe(true);
  });

  it('plasserer blinkende markør rett etter siste skrevne bokstav og flytter den ved skriving og sletting', () => {
    document.body.classList.add('layout-tommel', 'page-report');
    const dom = buildReportDom();
    initFeltLayout({ observations: [], selectedSpecies: null }, dom, {});

    const fieldWrap = document.querySelector('.felt-search-field');
    const caret = document.querySelector('.felt-search-caret');
    const kbWrap = document.getElementById('felt-thumb-kb');

    expect(fieldWrap).not.toBeNull();
    expect(caret.parentElement).toBe(fieldWrap);
    expect(dom.input.parentElement).toBe(fieldWrap);

    // Tomt felt -> markør helt til venstre (0px)
    dom.input.click();
    expect(caret.hidden).toBe(false);
    expect(parseFloat(caret.style.left)).toBe(0);

    // Skriv bokstaver -> markøren flytter seg til høyre etter hvert tegn
    kbWrap.querySelector('[data-kb-key="g"]').click();
    const leftAfter1 = parseFloat(caret.style.left);
    expect(leftAfter1).toBeGreaterThan(0);

    kbWrap.querySelector('[data-kb-key="r"]').click();
    kbWrap.querySelector('[data-kb-key="å"]').click();
    const leftAfter3 = parseFloat(caret.style.left);
    expect(leftAfter3).toBeGreaterThan(leftAfter1);

    // Slett ett tegn -> markøren flytter seg tilbake
    kbWrap.querySelector('[data-kb-key="BACKSPACE"]').click();
    const leftAfterBack = parseFloat(caret.style.left);
    expect(leftAfterBack).toBeLessThan(leftAfter3);
    expect(leftAfterBack).toBeGreaterThan(leftAfter1);

    // Tøm hele søkefeltet -> tilbake til 0px
    document.getElementById('felt-clear-search').click();
    expect(parseFloat(caret.style.left)).toBe(0);
  });

  it('viser minikart mellom lokalitetslinja og trykkeområdet med valgt lokalitet sentrert', async () => {
    const setViewMock = vi.fn();
    const invalidateSizeMock = vi.fn();
    const clearLayersMock = vi.fn();
    const circleMarkerMock = vi.fn(() => ({ addTo: vi.fn() }));
    const tileLayerMock = vi.fn(() => ({ addTo: vi.fn() }));
    const layerGroupMock = vi.fn(() => ({ addTo: vi.fn(() => ({ clearLayers: clearLayersMock })) }));
    const mapMock = vi.fn(() => ({
      setView: setViewMock,
      invalidateSize: invalidateSizeMock,
    }));
    window.L = {
      map: mapMock,
      tileLayer: tileLayerMock,
      layerGroup: layerGroupMock,
      circleMarker: circleMarkerMock,
      circle: vi.fn(() => ({ addTo: vi.fn() })),
      polygon: vi.fn(() => ({ addTo: vi.fn(() => ({ getBounds: vi.fn() })) })),
    };

    try {
      document.body.classList.add('layout-tommel', 'page-report');
      const dom = buildReportDom();
      const state = {
        observations: [],
        selectedSpecies: null,
        currentPlaceName: 'Svortland-Søri',
        currentPlaceId: 42,
        currentAoSites: [
          { id: 42, name: 'Svortland-Søri', lat: 59.7912, lon: 5.2045 },
          { id: 99, name: 'Bliamonumentet', lat: 59.8123, lon: 5.1889 },
        ],
      };

      initFeltLayout(state, dom, {});
      await Promise.resolve();
      await Promise.resolve();

      const mapCard = document.getElementById('felt-mini-map-card');
      const locPinned = document.getElementById('loc-pinned');
      expect(mapCard).not.toBeNull();
      expect(mapCard.parentElement).toBe(locPinned.parentElement);
      expect(mapCard.dataset.hasSite).toBe('true');
      expect(mapCard.dataset.centerLat).toBe('59.79120');
      expect(mapCard.dataset.centerLon).toBe('5.20450');

      expect(mapMock).toHaveBeenCalledTimes(1);
      expect(tileLayerMock).toHaveBeenCalledWith(
        expect.stringContaining('tile.openstreetmap.org'),
        expect.objectContaining({ crossOrigin: 'anonymous' })
      );
      expect(tileLayerMock).toHaveBeenCalledWith(
        expect.stringContaining('cache.kartverket.no'),
        expect.objectContaining({ crossOrigin: 'anonymous' })
      );
      expect(mapCard.dataset.baseLayer).toBe('OpenStreetMap');
      expect(setViewMock).toHaveBeenCalledWith([59.7912, 5.2045], 15, { animate: false });
      expect(circleMarkerMock).toHaveBeenCalledWith([59.7912, 5.2045], expect.any(Object));

      // Bytte lokalitet -> sentrerer på ny valgt lokalitet
      state.currentPlaceName = 'Bliamonumentet';
      state.currentPlaceId = 99;
      dom.placeInput.value = 'Bliamonumentet';
      document.dispatchEvent(new CustomEvent('lokalitet:valgt'));

      expect(mapCard.dataset.centerLat).toBe('59.81230');
      expect(mapCard.dataset.centerLon).toBe('5.18890');
      expect(setViewMock).toHaveBeenLastCalledWith([59.8123, 5.1889], 15, { animate: false });
    } finally {
      delete window.L;
    }
  });

  it('bruker same kartgrunnlag som vanleg kart, byter til Kartverket Topo i offline og lagrar lagval', async () => {
    const addedLayers = [];
    const removedLayers = [];
    const makeLayer = (url) => {
      const layer = {
        url,
        redraw: vi.fn(),
        addTo: vi.fn(() => {
          addedLayers.push(url);
          return layer;
        }),
      };
      return layer;
    };
    window.L = {
      map: vi.fn(() => ({
        setView: vi.fn(),
        invalidateSize: vi.fn(),
        removeLayer: vi.fn((layer) => removedLayers.push(layer.url)),
      })),
      tileLayer: vi.fn((url) => makeLayer(url)),
      layerGroup: vi.fn(() => ({ addTo: vi.fn(() => ({ clearLayers: vi.fn() })) })),
      circleMarker: vi.fn(() => ({ addTo: vi.fn() })),
      marker: vi.fn(() => ({ addTo: vi.fn() })),
      divIcon: vi.fn((opts) => opts),
      circle: vi.fn(() => ({ addTo: vi.fn() })),
      polygon: vi.fn(() => ({ addTo: vi.fn(() => ({ getBounds: vi.fn() })) })),
    };

    try {
      document.body.classList.add('layout-tommel', 'page-report');
      const dom = buildReportDom();
      const state = {
        observations: [],
        selectedSpecies: null,
        currentPlaceName: 'Svortland-Søri',
        currentPlaceId: 42,
        currentAoSites: [{ id: 42, name: 'Svortland-Søri', lat: 59.7912, lon: 5.2045 }],
      };

      initFeltLayout(state, dom, {});
      await Promise.resolve();
      await Promise.resolve();

      const mapCard = document.getElementById('felt-mini-map-card');
      const attrEl = document.getElementById('felt-mini-map-attr');
      const layerBtn = document.getElementById('felt-mini-map-layer');

      // Standard i hybrid/online er OpenStreetMap (likt map.js)
      expect(mapCard.dataset.baseLayer).toBe('OpenStreetMap');
      expect(attrEl.textContent).toContain('OpenStreetMap');
      expect(addedLayers[addedLayers.length - 1]).toContain('tile.openstreetmap.org');

      // Trykk på lagknappen -> byter til Kartverket Topo og lagrar preferanse
      layerBtn.click();
      expect(mapCard.dataset.baseLayer).toBe('Kartverket Topo');
      expect(attrEl.textContent).toContain('Kartverket');
      expect(localStorage.getItem('ao_map_baselayer_v1')).toBe('Kartverket Topo');
      expect(addedLayers[addedLayers.length - 1]).toContain('cache.kartverket.no/v1/wmts/1.0.0/topo/');

      // Trykk igjen -> Kartverket Gråtone
      layerBtn.click();
      expect(mapCard.dataset.baseLayer).toBe('Kartverket Gråtone');
      expect(addedLayers[addedLayers.length - 1]).toContain('topograatone');

      // Byt til offline-modus -> skal automatisk skifta til Kartverket Topo (offline-områda)
      localStorage.setItem('network_mode_v1', 'offline');
      window.dispatchEvent(new CustomEvent('network_mode_changed', { detail: { mode: 'offline' } }));
      expect(mapCard.dataset.baseLayer).toBe('Kartverket Topo');
      expect(addedLayers[addedLayers.length - 1]).toContain('cache.kartverket.no/v1/wmts/1.0.0/topo/');

      // Tilbake til hybrid -> gjenopprettar lagra lagval (Kartverket Gråtone)
      localStorage.setItem('network_mode_v1', 'hybrid');
      window.dispatchEvent(new CustomEvent('network_mode_changed', { detail: { mode: 'hybrid' } }));
      expect(mapCard.dataset.baseLayer).toBe('Kartverket Gråtone');
    } finally {
      delete window.L;
    }
  });

  it('lar brukar overstyra kor mange pillar som er i rad 1 og 2, og viser «Plasser snøggknapp her» på tom rad', () => {
    document.body.classList.add('layout-tommel', 'page-report');
    saveActivityPills(
      [
        { label: 'Stasjonær', value: 'Stasjonær', short: 'S' },
        { label: 'Rastende', value: 'Rastende', short: 'R' },
        { label: 'Overflygende', value: 'Overflygende', short: 'O' },
        { label: 'Næringssøkende', value: 'Næringssøkende', short: 'N' },
      ],
      '8'
    );
    const dom = buildReportDom();
    const state = {
      observations: [],
      selectedSpecies: { taxonName: 'Kjøttmeis', nynorsk: 'kjøtmeis' },
      selectedSpeciesGroup: '8',
    };

    initFeltLayout(state, dom, {});

    // 4 korte piller havnar som standard på rad 2, med tom rad 1 som viser «Plasser snøggknapp her»
    let rows = document.querySelectorAll('#felt-activity-grid .felt-activity-row');
    expect(rows.length).toBe(2);
    expect(rows[0].classList.contains('is-empty-row')).toBe(true);
    expect(rows[0].textContent).toContain('Plasser snøggknapp her');
    expect(rows[1].querySelectorAll('.felt-act-btn').length).toBe(4);

    // Dra ein pill frå rad 2 opp til tom rad 1
    let pills = document.querySelectorAll('#felt-activity-grid .felt-act-btn');
    pills[0].dispatchEvent(new Event('dragstart', { bubbles: true }));
    rows[0].dispatchEvent(new Event('dragover', { bubbles: true, cancelable: true }));
    rows[0].dispatchEvent(new Event('drop', { bubbles: true, cancelable: true }));

    rows = document.querySelectorAll('#felt-activity-grid .felt-activity-row');
    expect(rows[0].classList.contains('is-empty-row')).toBe(false);
    expect(rows[0].querySelectorAll('.felt-act-btn').length).toBe(1);
    expect(rows[1].querySelectorAll('.felt-act-btn').length).toBe(3);

    // Dra den eine pillen tilbake ned i rad 2 -> rad 1 blir tom igjen med stipla plasshaldar
    pills = document.querySelectorAll('#felt-activity-grid .felt-act-btn');
    pills[0].dispatchEvent(new Event('dragstart', { bubbles: true }));
    rows[1].dispatchEvent(new Event('dragover', { bubbles: true, cancelable: true }));
    rows[1].dispatchEvent(new Event('drop', { bubbles: true, cancelable: true }));

    rows = document.querySelectorAll('#felt-activity-grid .felt-activity-row');
    expect(rows[0].classList.contains('is-empty-row')).toBe(true);
    expect(rows[0].querySelector('.felt-activity-drop-hint')?.textContent).toBe('Plasser snøggknapp her');
    expect(rows[1].querySelectorAll('.felt-act-btn').length).toBe(4);
  });

  it('bruker same lokalitetsfarge på minikartet som på hovudkartet og legg til pulserande markør', async () => {
    const circleMarkerMock = vi.fn(() => ({ addTo: vi.fn() }));
    const markerMock = vi.fn(() => ({ addTo: vi.fn() }));
    const divIconMock = vi.fn((opts) => opts);
    window.L = {
      map: vi.fn(() => ({ setView: vi.fn(), invalidateSize: vi.fn() })),
      tileLayer: vi.fn(() => ({ addTo: vi.fn() })),
      layerGroup: vi.fn(() => ({ addTo: vi.fn(() => ({ clearLayers: vi.fn() })) })),
      circleMarker: circleMarkerMock,
      marker: markerMock,
      divIcon: divIconMock,
      circle: vi.fn(() => ({ addTo: vi.fn() })),
      polygon: vi.fn(() => ({ addTo: vi.fn(() => ({ getBounds: vi.fn() })) })),
    };

    try {
      document.body.classList.add('layout-tommel', 'page-report');
      const dom = buildReportDom();
      const state = {
        observations: [],
        selectedSpecies: null,
        currentPlaceName: 'Offentleg',
        currentPlaceId: 1,
        currentAoSites: [
          { id: 1, name: 'Offentleg', lat: 59.79, lon: 5.20 },
          { id: 2, name: 'Min privat', lat: 59.80, lon: 5.21, isMine: true, isPrivate: true },
          { id: 3, name: 'Andres privat', lat: 59.81, lon: 5.22, raw: { isPrivate: true } },
          { id: 4, name: 'Superlok', lat: 59.82, lon: 5.23, isSuper: true },
        ],
      };

      initFeltLayout(state, dom, {});
      await Promise.resolve();
      await Promise.resolve();

      const mapCard = document.getElementById('felt-mini-map-card');
      // Offentleg -> grøn (#22c55e) + pulserande markør
      expect(mapCard.dataset.siteColor).toBe('#22c55e');
      expect(divIconMock).toHaveBeenCalledWith(expect.objectContaining({ className: 'felt-site-pulse-icon' }));
      expect(circleMarkerMock).toHaveBeenLastCalledWith(
        [59.79, 5.20],
        expect.objectContaining({ fillColor: '#22c55e', stroke: false, className: 'felt-site-dot-pulse' })
      );

      // Egen privat -> gul (#eab308) med mørkare diffus is-yellow pulsering og rein prikk utan annan farge rundt
      state.currentPlaceName = 'Min privat';
      state.currentPlaceId = 2;
      dom.placeInput.value = 'Min privat';
      document.dispatchEvent(new CustomEvent('lokalitet:valgt'));
      expect(mapCard.dataset.siteColor).toBe('#eab308');
      expect(divIconMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          className: 'felt-site-pulse-icon',
          iconSize: [64, 64],
          html: expect.stringContaining('felt-site-pulse-ring is-yellow'),
        })
      );
      expect(circleMarkerMock).toHaveBeenLastCalledWith(
        [59.80, 5.21],
        expect.objectContaining({ fillColor: '#eab308', stroke: false, className: 'felt-site-dot-pulse' })
      );

      // Andres privat -> gul (#eab308)
      state.currentPlaceName = 'Andres privat';
      state.currentPlaceId = 3;
      dom.placeInput.value = 'Andres privat';
      document.dispatchEvent(new CustomEvent('lokalitet:valgt'));
      expect(mapCard.dataset.siteColor).toBe('#eab308');

      // Superlokalitet -> mørkegrøn (#15803d)
      state.currentPlaceName = 'Superlok';
      state.currentPlaceId = 4;
      dom.placeInput.value = 'Superlok';
      document.dispatchEvent(new CustomEvent('lokalitet:valgt'));
      expect(mapCard.dataset.siteColor).toBe('#15803d');

      // Tastatur-lukkeknapp viser «Lat att» på nynorsk
      expect(document.getElementById('felt-kb-close-btn').textContent).toBe('Lat att');
    } finally {
      delete window.L;
    }
  });

  it('sentrerer minikartet på GPS ved trykk på sikteknappen og vekslar tilbake til vald lokalitet ved nytt trykk', async () => {
    let currentCenter = { lat: 59.7912, lng: 5.2045 };
    const flyToMock = vi.fn(([lat, lon]) => {
      currentCenter = { lat, lng: lon };
    });
    const setViewMock = vi.fn(([lat, lon]) => {
      currentCenter = { lat, lng: lon };
    });

    window.L = {
      map: vi.fn(() => ({
        setView: setViewMock,
        flyTo: flyToMock,
        getCenter: () => currentCenter,
        getZoom: () => 15,
        invalidateSize: vi.fn(),
        removeLayer: vi.fn(),
      })),
      tileLayer: vi.fn(() => ({ addTo: vi.fn() })),
      layerGroup: vi.fn(() => ({ addTo: vi.fn(() => ({ clearLayers: vi.fn() })) })),
      circleMarker: vi.fn(() => ({ addTo: vi.fn() })),
      marker: vi.fn(() => ({ addTo: vi.fn() })),
      divIcon: vi.fn((opts) => opts),
      circle: vi.fn(() => ({ addTo: vi.fn() })),
      polygon: vi.fn(() => ({ addTo: vi.fn(() => ({ getBounds: vi.fn() })) })),
    };

    const origGeo = navigator.geolocation;
    const getCurrentPositionMock = vi.fn((success) => {
      success({ coords: { latitude: 59.825, longitude: 5.25, accuracy: 25 } });
    });
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition: getCurrentPositionMock },
    });

    try {
      document.body.classList.add('layout-tommel', 'page-report');
      const dom = buildReportDom();
      const state = {
        observations: [],
        selectedSpecies: null,
        currentPlaceName: 'Svortland-Søri',
        currentPlaceId: 42,
        currentAoSites: [{ id: 42, name: 'Svortland-Søri', lat: 59.7912, lon: 5.2045 }],
      };

      initFeltLayout(state, dom, {});
      await Promise.resolve();
      await Promise.resolve();

      const recenterBtn = document.getElementById('felt-mini-map-recenter');
      const toastEl = document.getElementById('felt-mini-map-toast');

      // 1. trykk: hentar GPS og flyg til brukerens posisjon
      recenterBtn.click();
      expect(getCurrentPositionMock).toHaveBeenCalledTimes(1);
      expect(flyToMock).toHaveBeenLastCalledWith([59.825, 5.25], 15, expect.any(Object));
      expect(recenterBtn.classList.contains('is-active')).toBe(true);
      expect(toastEl.hidden).toBe(false);
      expect(toastEl.textContent).toBe('Min posisjon');

      // 2. trykk mens kartet står på GPS: flyg tilbake til vald lokalitet
      recenterBtn.click();
      expect(flyToMock).toHaveBeenLastCalledWith([59.7912, 5.2045], 15, expect.any(Object));
      expect(recenterBtn.classList.contains('is-active')).toBe(false);
      expect(toastEl.textContent).toBe('Svortland-Søri');
    } finally {
      delete window.L;
      Object.defineProperty(navigator, 'geolocation', {
        configurable: true,
        value: origGeo,
      });
    }
  });

  it('brukar mjuk flyToBounds (ikkje hard fitBounds) og ignorerer gamalt GPS-svar ved retur til polygonlokalitet', async () => {
    let currentCenter = { lat: 59.7912, lng: 5.2045 };
    const flyToMock = vi.fn(([lat, lon]) => {
      currentCenter = { lat, lng: lon };
    });
    const flyToBoundsMock = vi.fn(() => {
      currentCenter = { lat: 59.7912, lng: 5.2045 };
    });
    const fitBoundsMock = vi.fn();
    const invalidateSizeMock = vi.fn();

    window.L = {
      map: vi.fn(() => ({
        setView: vi.fn(),
        flyTo: flyToMock,
        flyToBounds: flyToBoundsMock,
        fitBounds: fitBoundsMock,
        getCenter: () => currentCenter,
        getZoom: () => 15,
        getSize: () => ({ x: 320, y: 180 }),
        invalidateSize: invalidateSizeMock,
        removeLayer: vi.fn(),
      })),
      tileLayer: vi.fn(() => ({ addTo: vi.fn() })),
      layerGroup: vi.fn(() => ({ addTo: vi.fn(() => ({ clearLayers: vi.fn() })) })),
      circleMarker: vi.fn(() => ({ addTo: vi.fn() })),
      marker: vi.fn(() => ({ addTo: vi.fn() })),
      divIcon: vi.fn((opts) => opts),
      circle: vi.fn(() => ({ addTo: vi.fn() })),
      latLngBounds: vi.fn((pts) => ({ pts })),
      polygon: vi.fn(() => ({ addTo: vi.fn(() => ({ getBounds: vi.fn(() => ({ _poly: true })) })) })),
    };

    const origGeo = navigator.geolocation;
    let pendingGeoSuccess = null;
    const getCurrentPositionMock = vi.fn((success) => {
      pendingGeoSuccess = success;
    });
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition: getCurrentPositionMock },
    });

    try {
      document.body.classList.add('layout-tommel', 'page-report');
      const dom = buildReportDom();
      const state = {
        observations: [],
        selectedSpecies: null,
        currentPlaceName: 'Våtmarkspolygon',
        currentPlaceId: 77,
        currentPosition: { lat: 59.825, lon: 5.25, accuracy: 20, isFallback: false },
        currentAoSites: [{
          id: 77,
          name: 'Våtmarkspolygon',
          lat: 59.7912,
          lon: 5.2045,
          raw: {
            isPolygon: true,
            polygonCoordinates: [
              [5.203, 59.790],
              [5.206, 59.790],
              [5.206, 59.792],
            ],
          },
        }],
      };

      initFeltLayout(state, dom, {});
      await Promise.resolve();
      await Promise.resolve();

      fitBoundsMock.mockClear();
      invalidateSizeMock.mockClear();

      const recenterBtn = document.getElementById('felt-mini-map-recenter');

      // 1. trykk: hoppar IKKE til gamal lagra posisjon før fersk GPS er klar
      recenterBtn.click();
      expect(flyToMock).not.toHaveBeenCalled();
      expect(recenterBtn.classList.contains('is-locating')).toBe(true);
      expect(invalidateSizeMock).not.toHaveBeenCalled();

      // Ferskt GPS-oppslag kjem inn -> flyg mjukt éin gong til ny posisjon
      pendingGeoSuccess?.({ coords: { latitude: 59.825, longitude: 5.25, accuracy: 15 } });
      expect(flyToMock).toHaveBeenCalledTimes(1);
      expect(flyToMock).toHaveBeenCalledWith([59.825, 5.25], 15, { duration: 0.6 });
      expect(recenterBtn.classList.contains('is-locating')).toBe(false);

      // 2. trykk: flyg mjukt tilbake til polygonlokaliteten med flyToBounds (aldri hard fitBounds)
      recenterBtn.click();
      expect(flyToBoundsMock).toHaveBeenCalledTimes(1);
      expect(flyToBoundsMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ padding: [22, 22], maxZoom: 16, duration: 0.6 }),
      );
      expect(fitBoundsMock).not.toHaveBeenCalled();
      expect(invalidateSizeMock).not.toHaveBeenCalled();
      expect(recenterBtn.classList.contains('is-active')).toBe(false);

      // Dersom eit forseinka GPS-svar kjem inn etter retur, skal det ikkje riva kartet bort att
      flyToMock.mockClear();
      pendingGeoSuccess?.({ coords: { latitude: 59.826, longitude: 5.251, accuracy: 15 } });
      expect(flyToMock).not.toHaveBeenCalled();
    } finally {
      delete window.L;
      Object.defineProperty(navigator, 'geolocation', {
        configurable: true,
        value: origGeo,
      });
    }
  });

  it('ventar i eit kort roe-vindauge før innzooming når brukaren har flytta seg til ny posisjon', async () => {
    vi.useFakeTimers();
    let currentCenter = { lat: 59.7912, lng: 5.2045 };
    const flyToMock = vi.fn(([lat, lon]) => {
      currentCenter = { lat, lng: lon };
    });
    const setViewMock = vi.fn(([lat, lon]) => {
      currentCenter = { lat, lng: lon };
    });

    window.L = {
      map: vi.fn(() => ({
        setView: setViewMock,
        flyTo: flyToMock,
        getCenter: () => currentCenter,
        getZoom: () => 13,
        getSize: () => ({ x: 320, y: 180 }),
        invalidateSize: vi.fn(),
        removeLayer: vi.fn(),
      })),
      tileLayer: vi.fn(() => ({ addTo: vi.fn() })),
      layerGroup: vi.fn(() => ({ addTo: vi.fn(() => ({ clearLayers: vi.fn() })) })),
      circleMarker: vi.fn(() => ({ addTo: vi.fn() })),
      marker: vi.fn(() => ({ addTo: vi.fn() })),
      divIcon: vi.fn((opts) => opts),
      circle: vi.fn(() => ({ addTo: vi.fn() })),
      polygon: vi.fn(() => ({ addTo: vi.fn(() => ({ getBounds: vi.fn() })) })),
    };

    const origGeo = navigator.geolocation;
    let watchSuccess = null;
    const clearWatchMock = vi.fn();
    const watchPositionMock = vi.fn((success) => {
      watchSuccess = success;
      return 77;
    });
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: { watchPosition: watchPositionMock, clearWatch: clearWatchMock },
    });

    try {
      document.body.classList.add('layout-tommel', 'page-report');
      const dom = buildReportDom();
      const state = {
        observations: [],
        selectedSpecies: null,
        currentPlaceName: 'Svortland-Søri',
        currentPlaceId: 42,
        currentPosition: { lat: 59.7912, lon: 5.2045, accuracy: 12, isFallback: false },
        currentAoSites: [{ id: 42, name: 'Svortland-Søri', lat: 59.7912, lon: 5.2045 }],
      };

      initFeltLayout(state, dom, {});
      await Promise.resolve();
      await Promise.resolve();
      flyToMock.mockClear();
      setViewMock.mockClear();

      const recenterBtn = document.getElementById('felt-mini-map-recenter');
      const toastEl = document.getElementById('felt-mini-map-toast');

      recenterBtn.click();
      expect(watchPositionMock).toHaveBeenCalledTimes(1);
      expect(recenterBtn.classList.contains('is-locating')).toBe(true);
      expect(toastEl.textContent).toBe('Finn posisjon …');
      expect(flyToMock).not.toHaveBeenCalled();

      // Første måling er eit grovt/gamalt fix — kartet skal ikkje hoppa enno
      watchSuccess({
        coords: { latitude: 59.792, longitude: 5.206, accuracy: 180 },
        timestamp: Date.now() - 8000,
      });
      expect(flyToMock).not.toHaveBeenCalled();

      // Ny måling etter 900 ms på den ekte nye posisjonen — framleis i roe-vindauget
      vi.advanceTimersByTime(900);
      watchSuccess({
        coords: { latitude: 59.812, longitude: 5.225, accuracy: 18 },
        timestamp: Date.now(),
      });
      expect(flyToMock).not.toHaveBeenCalled();

      // Etter roe-vindauget (1800 ms totalt) zoomar kartet inn éin roleg gong til ny posisjon
      vi.advanceTimersByTime(950);
      expect(clearWatchMock).toHaveBeenCalledWith(77);
      expect(recenterBtn.classList.contains('is-locating')).toBe(false);
      expect(flyToMock).toHaveBeenCalledTimes(1);
      expect(flyToMock).toHaveBeenLastCalledWith([59.812, 5.225], 15, expect.any(Object));
      expect(toastEl.textContent).toBe('Min posisjon');
    } finally {
      vi.useRealTimers();
      delete window.L;
      Object.defineProperty(navigator, 'geolocation', {
        configurable: true,
        value: origGeo,
      });
    }
  });

  it('viser alle lokalitetar på minikartet, lar brukar byta lokalitet direkte, pulserer heile polygonet og har vertikale kontrollknappar utan Vel-knapp', async () => {
    const circleMarkerRecords = [];
    const circleRecords = [];
    const polygonRecords = [];
    const divIconMock = vi.fn((opts) => opts);
    const makeInteractiveLayer = (records, coords, opts) => {
      const handlers = {};
      const layer = {
        coords,
        opts,
        addTo: vi.fn(() => layer),
        bindTooltip: vi.fn(() => layer),
        getBounds: vi.fn(() => ({ _bounds: coords })),
        on: vi.fn((ev, fn) => {
          handlers[ev] = fn;
          return layer;
        }),
        trigger: (ev) => handlers[ev]?.({}),
      };
      records.push(layer);
      return layer;
    };

    const zoomInMock = vi.fn();
    const zoomOutMock = vi.fn();
    window.L = {
      map: vi.fn(() => ({
        setView: vi.fn(),
        flyTo: vi.fn(),
        fitBounds: vi.fn(),
        zoomIn: zoomInMock,
        zoomOut: zoomOutMock,
        invalidateSize: vi.fn(),
        removeLayer: vi.fn(),
      })),
      tileLayer: vi.fn(() => ({ addTo: vi.fn() })),
      layerGroup: vi.fn(() => ({ addTo: vi.fn(() => ({ clearLayers: vi.fn() })) })),
      circleMarker: vi.fn((coords, opts) => makeInteractiveLayer(circleMarkerRecords, coords, opts)),
      polygon: vi.fn((coords, opts) => makeInteractiveLayer(polygonRecords, coords, opts)),
      marker: vi.fn(() => ({ addTo: vi.fn() })),
      divIcon: divIconMock,
      circle: vi.fn((coords, opts) => makeInteractiveLayer(circleRecords, coords, opts)),
    };

    try {
      document.body.classList.add('layout-tommel', 'page-report');
      const dom = buildReportDom();
      const selectLocation = vi.fn((name, siteId, isMine, siteObj) => {
        state.currentPlaceName = name;
        state.currentPlaceId = siteId;
        state.currentPlaceCoords = {
          lat: siteObj.lat,
          lon: siteObj.lon,
          acc: siteObj.raw?.accuracy ?? siteObj.acc ?? null,
          polygon: siteObj.polygon || null,
        };
        dom.placeInput.value = name;
        document.dispatchEvent(new CustomEvent('lokalitet:valgt'));
      });

      const polyCoords = [
        [5.20, 59.79],
        [5.21, 59.79],
        [5.21, 59.80],
        [5.20, 59.80],
      ];
      const state = {
        observations: [],
        selectedSpecies: null,
        currentPlaceName: 'Polygonlokalitet',
        currentPlaceId: 10,
        currentAoSites: [
          { id: 10, name: 'Polygonlokalitet', lat: 59.795, lon: 5.205, polygon: polyCoords },
          { id: 20, name: 'Nabolokalitet', lat: 59.81, lon: 5.22, raw: { accuracy: 250 } },
          { id: 30, name: 'Andres privat', lat: 59.82, lon: 5.23, raw: { isPrivate: true } },
        ],
      };

      initFeltLayout(state, dom, { selectLocation });
      await Promise.resolve();
      await Promise.resolve();

      // Ingen «Vel →»-knapp på tomt lokalitetskort
      expect(document.getElementById('felt-site-empty-btn')).toBeNull();

      // Kontrollknappane står med kartlag og utvid øvst, deretter GPS til venstre for zoom (+/−)
      const controlIds = Array.from(document.querySelectorAll('.felt-mini-map-controls .felt-mini-map-btn')).map(
        (b) => b.id
      );
      expect(controlIds).toEqual([
        'felt-mini-map-layer',
        'felt-mini-map-expand',
        'felt-mini-map-recenter',
        'felt-mini-map-zoom-in',
        'felt-mini-map-zoom-out',
      ]);
      const zoomRow = document.querySelector('.felt-mini-map-zoom-row');
      expect(zoomRow?.children[0]?.id).toBe('felt-mini-map-recenter');
      expect(zoomRow?.children[1]?.classList.contains('felt-mini-map-zoom-group')).toBe(true);

      // GPS-ikonet i minikartet matcher posisjonsikonet i hovedkartet (r="7" + 4 streker)
      expect(document.querySelector('#felt-mini-map-recenter svg circle')?.getAttribute('r')).toBe('7');
      expect(document.querySelectorAll('#felt-mini-map-recenter svg line').length).toBe(4);

      document.getElementById('felt-mini-map-zoom-in').click();
      document.getElementById('felt-mini-map-zoom-out').click();
      expect(zoomInMock).toHaveBeenCalledTimes(1);
      expect(zoomOutMock).toHaveBeenCalledTimes(1);

      // Når polygonlokalitet er valt: heile polygonet pulserer (halo + pulse) og får stipla høgkontrast-linje, og INGEN senterprikk/sonar
      expect(polygonRecords.some((p) => p.opts?.className === 'felt-site-polygon-pulse')).toBe(true);
      expect(polygonRecords.some((p) => p.opts?.className === 'felt-site-polygon-halo')).toBe(true);
      const marchPoly = polygonRecords.find((p) => p.opts?.className === 'felt-site-polygon-march');
      expect(marchPoly).toBeDefined();
      expect(marchPoly?.opts?.fill).toBe(false);
      expect(marchPoly?.opts?.color).toBe('#ffffff');
      expect(marchPoly?.opts?.dashArray).toBe('8 8');
      expect(marchPoly?.opts?.interactive).toBe(false);
      expect(divIconMock).not.toHaveBeenCalled();
      expect(circleMarkerRecords.some((c) => c.opts?.className === 'felt-site-dot-pulse')).toBe(false);

      // Nabolokalitet vert vist på minikartet både med punktmarkør OG stipla radius-sirkel (250 m), som i hovudkartet
      const otherSiteCircles = circleRecords.filter((c) => c.opts?.className === 'felt-mini-map-site-radius');
      expect(otherSiteCircles.length).toBe(1);
      expect(otherSiteCircles[0].coords).toEqual([59.81, 5.22]);
      expect(otherSiteCircles[0].opts.radius).toBe(250);
      expect(otherSiteCircles[0].opts.dashArray).toBe('5 5');

      const otherSiteMarkers = circleMarkerRecords.filter((c) => c.opts?.className === 'felt-mini-map-site-dot');
      expect(otherSiteMarkers.length).toBe(1);
      expect(otherSiteMarkers[0].coords).toEqual([59.81, 5.22]);

      // Klikk på radius-sirkelen til Nabolokalitet direkte i minikartet -> byter lokalitet og opnar tastaturet direkte
      otherSiteCircles[0].trigger('click');
      expect(selectLocation).toHaveBeenCalledWith(
        'Nabolokalitet',
        20,
        false,
        expect.objectContaining({ id: 20, name: 'Nabolokalitet' })
      );
      expect(document.getElementById('felt-mini-map-toast').textContent).toBe('Nabolokalitet');
      document.dispatchEvent(new CustomEvent('lokalitet:valgt'));
      expect(document.body.classList.contains('felt-thumb-kb-open')).toBe(true);
    } finally {
      delete window.L;
    }
  });

  it('har oppdatert botnlinje (Liste/Send inn og Fellestur, utan Lokalitet og Send inn) og meny med ikon og nye val', () => {
    document.body.classList.add('layout-tommel', 'page-report');
    const dom = buildReportDom();
    const forceUpdateBtn = document.createElement('button');
    forceUpdateBtn.id = 'force-update-btn';
    const forceUpdateClick = vi.fn();
    forceUpdateBtn.addEventListener('click', forceUpdateClick);
    document.body.appendChild(forceUpdateBtn);

    initFeltLayout({ observations: [], selectedSpecies: null }, dom, {});

    const nav = document.getElementById('felt-bottom-nav');
    const navKeys = Array.from(nav.querySelectorAll('[data-felt-nav]')).map((el) => el.dataset.feltNav);
    expect(navKeys).toEqual(['fellestur', 'list', 'snakk', 'menu']);
    expect(nav.querySelector('[data-felt-nav="register"]')).toBeNull();
    expect(nav.querySelector('[data-felt-nav="site"]')).toBeNull();
    expect(nav.querySelector('[data-felt-nav="send"]')).toBeNull();
    expect(nav.querySelector('[data-felt-nav-label="list"]').textContent).toBe('Liste');
    expect(nav.querySelector('[data-felt-nav-label="send_short"]').textContent).toBe('Send');
    expect(nav.querySelector('[data-felt-nav-label="snakk"]').textContent).toBe('Snakk');
    const listSendIcons = Array.from(nav.querySelectorAll('.felt-nav-list-send-icons svg')).map(
      (svg) => svg.dataset.feltIcon
    );
    expect(listSendIcons).toEqual(['list', 'send']);
    expect(nav.querySelector('.felt-nav-list-send-labels').nextElementSibling).toBe(
      nav.querySelector('.felt-nav-list-send-icons')
    );
    expect(nav.querySelector('[data-felt-nav="fellestur"]').getAttribute('href')).toBe('/fellestur.html');

    // Kontekstavhengig Snakk-knapp:
    const taleToggles = [];
    document.addEventListener('tale:toggle', (e) => taleToggles.push(e.detail?.felt));
    const snakkBtn = nav.querySelector('[data-felt-nav="snakk"]');

    // 1) På hovudskjermen -> art
    snakkBtn.click();
    expect(taleToggles).toEqual(['art']);

    // 2) På Lokalitet-visinga -> ikkje lukk, start lokalitet
    document.getElementById('loc-change-btn').click();
    const sheetBackdrop = document.getElementById('felt-sheet-backdrop');
    expect(sheetBackdrop.hidden).toBe(false);
    snakkBtn.click();
    expect(sheetBackdrop.hidden).toBe(false);
    expect(taleToggles).toEqual(['art', 'lokasjon']);

    // Aktiv tilstand på Snakk-knappen medan opptaket går, og nytt trykk stoppar utan å lukka Lokalitet
    document.dispatchEvent(new CustomEvent('tale:tilstand', { detail: { tilstand: 'opptak', felt: 'lokasjon' } }));
    expect(snakkBtn.classList.contains('is-recording')).toBe(true);
    expect(snakkBtn.getAttribute('aria-pressed')).toBe('true');
    snakkBtn.click();
    expect(sheetBackdrop.hidden).toBe(false);
    expect(taleToggles).toEqual(['art', 'lokasjon', 'lokasjon']);
    document.dispatchEvent(new CustomEvent('tale:tilstand', { detail: { tilstand: 'klar', felt: 'lokasjon' } }));
    expect(snakkBtn.classList.contains('is-recording')).toBe(false);

    // 3) På andre visingar (t.d. Liste) -> lukk visinga og start art
    nav.querySelector('[data-felt-nav="list"]').click();
    expect(sheetBackdrop.hidden).toBe(false);
    snakkBtn.click();
    expect(sheetBackdrop.hidden).toBe(true);
    expect(taleToggles).toEqual(['art', 'lokasjon', 'lokasjon', 'art']);

    // Opne menyen
    nav.querySelector('[data-felt-nav="menu"]').click();
    const sheetBody = document.getElementById('felt-sheet-body');

    // Nettverksmodus, Registreringsmodus, Artsgruppe, Tema, Tommelgrep, Tommeltastatur, Vilkår, Endringslogg og Hent nyaste versjon er fjerna frå menyen
    expect(sheetBody.querySelector('#felt-m-mode')).toBeNull();
    expect(sheetBody.querySelector('#felt-m-net')).toBeNull();
    expect(sheetBody.querySelector('#felt-m-hand')).toBeNull();
    expect(sheetBody.querySelector('#felt-m-kb')).toBeNull();
    expect(sheetBody.querySelector('#felt-m-theme')).toBeNull();
    expect(sheetBody.querySelector('#felt-m-group')).toBeNull();
    expect(sheetBody.querySelector('#felt-m-standard')).toBeNull();
    expect(sheetBody.querySelector('#felt-m-update')).toBeNull();
    expect(sheetBody.querySelector('a[href="/vilkar.html"]')).toBeNull();
    expect(sheetBody.querySelector('a[href="/changelog.html"]')).toBeNull();

    // Sortert frå botnen til toppen: 1. Innstillingar, 2. Artsobservasjoner, 3. AO-konto, 4. Varsel, 5. Start omvising (knapp, ingen href), 6. Hjelp, 7. Om
    const menuItems = Array.from(sheetBody.querySelectorAll('.felt-option-btn'));
    expect(menuItems.map((el) => el.getAttribute('href'))).toEqual([
      '/om.html',
      '/help.html',
      null,
      '/varsler.html',
      '/profil.html',
      '/artsobservasjoner.html',
      '/settings.html',
    ]);
    expect(menuItems.every((item) => item.querySelector('.felt-option-icon svg, .felt-option-icon img') !== null)).toBe(true);

    // «Start omvising» lukkar arket og sender hendinga som onboarding-tour.js lyttar på
    const tourBtn = sheetBody.querySelector('#felt-m-tour');
    expect(tourBtn).toBe(menuItems[2]);
    expect(tourBtn.textContent).toContain('Start omvising');
    const tourStart = vi.fn();
    document.addEventListener('kryss:start-tour', tourStart);
    tourBtn.click();
    document.removeEventListener('kryss:start-tour', tourStart);
    expect(tourStart).toHaveBeenCalledTimes(1);
    expect(document.getElementById('felt-sheet-backdrop').hidden).toBe(true);
    nav.querySelector('[data-felt-nav="menu"]').click();

    // Artsobservasjoner brukar same logo som vanleg modus
    const aoLink = sheetBody.querySelector('a[href="/artsobservasjoner.html"]');
    const aoImg = aoLink.querySelector('img.felt-option-ao-img');
    expect(aoImg).not.toBeNull();
    expect(aoImg.getAttribute('src')).toBe('/img/ao-favicon.png');
  });

  it('sorterer radius nedst, polygon i midten og punkt øvst på minikartet, og gjer valt radius klikkgjennomtrengelig', async () => {
    const panes = {};
    const circleMarkerRecords = [];
    const circleRecords = [];
    const polygonRecords = [];
    const makeLayer = (records, coords, opts) => {
      const handlers = {};
      const layer = {
        coords,
        opts,
        addTo: vi.fn(() => layer),
        bindTooltip: vi.fn(() => layer),
        getBounds: vi.fn(() => ({ _bounds: coords })),
        on: vi.fn((ev, fn) => {
          handlers[ev] = fn;
          return layer;
        }),
        trigger: (ev) => handlers[ev]?.({}),
      };
      records.push(layer);
      return layer;
    };

    window.L = {
      map: vi.fn(() => ({
        createPane: vi.fn((name) => {
          panes[name] = { style: {} };
          return panes[name];
        }),
        setView: vi.fn(),
        flyTo: vi.fn(),
        fitBounds: vi.fn(),
        invalidateSize: vi.fn(),
        removeLayer: vi.fn(),
      })),
      tileLayer: vi.fn(() => ({ addTo: vi.fn() })),
      layerGroup: vi.fn(() => ({ addTo: vi.fn(() => ({ clearLayers: vi.fn() })) })),
      circleMarker: vi.fn((coords, opts) => makeLayer(circleMarkerRecords, coords, opts)),
      polygon: vi.fn((coords, opts) => makeLayer(polygonRecords, coords, opts)),
      marker: vi.fn((coords, opts) => makeLayer([], coords, opts)),
      divIcon: vi.fn((opts) => opts),
      circle: vi.fn((coords, opts) => makeLayer(circleRecords, coords, opts)),
    };

    try {
      document.body.classList.add('layout-tommel', 'page-report');
      const dom = buildReportDom();
      const state = {
        observations: [],
        selectedSpecies: null,
        currentPlaceName: 'Valt radius',
        currentPlaceId: 1,
        currentPlaceCoords: { lat: 59.80, lon: 5.20, acc: 800 },
        currentAoSites: [
          { id: 1, name: 'Valt radius', lat: 59.80, lon: 5.20, raw: { accuracy: 800 } },
          { id: 2, name: 'Liten radius', lat: 59.801, lon: 5.201, raw: { accuracy: 150 } },
          { id: 3, name: 'Stor radius', lat: 59.802, lon: 5.202, raw: { accuracy: 500 } },
          { id: 4, name: 'Lite polygon', lat: 59.803, lon: 5.203, polygon: [[5.20, 59.80], [5.201, 59.80], [5.201, 59.801]] },
          { id: 5, name: 'Stort polygon', lat: 59.804, lon: 5.204, polygon: [[5.19, 59.79], [5.22, 59.79], [5.22, 59.82]] },
          { id: 6, name: 'Punktlokalitet', lat: 59.805, lon: 5.205 },
        ],
      };

      initFeltLayout(state, dom, { selectLocation: vi.fn() });
      await Promise.resolve();
      await Promise.resolve();

      // Z-index rekkefølge: radius < polygon < punkt < valt lokalitet < bruker
      expect(panes.miniMapRadiusPane.style.zIndex).toBeLessThan(panes.miniMapPolygonPane.style.zIndex);
      expect(panes.miniMapPolygonPane.style.zIndex).toBeLessThan(panes.miniMapPointPane.style.zIndex);
      expect(panes.miniMapPointPane.style.zIndex).toBeLessThan(panes.miniMapSelectedPane.style.zIndex);
      expect(panes.miniMapSelectedPane.style.zIndex).toBeLessThan(panes.miniMapUserPane.style.zIndex);

      // Radius-sirkler tegnes størst først i miniMapRadiusPane, og valgt radius ligger øverst i miniMapSelectedPane med interactive: false
      const otherRadii = circleRecords.filter((c) => c.opts?.className === 'felt-mini-map-site-radius');
      expect(otherRadii.map((c) => c.opts.radius)).toEqual([500, 150]);
      expect(otherRadii.every((c) => c.opts.pane === 'miniMapRadiusPane')).toBe(true);

      const selectedRadiusHalo = circleRecords.find((c) => c.opts?.className === 'felt-site-radius-halo');
      expect(selectedRadiusHalo).toBeDefined();
      expect(selectedRadiusHalo.opts.pane).toBe('miniMapSelectedPane');
      expect(selectedRadiusHalo.opts.interactive).toBe(false);

      const selectedRadius = circleRecords.find((c) => c.opts?.className === 'felt-site-shape-pulse');
      expect(selectedRadius.opts.pane).toBe('miniMapSelectedPane');
      expect(selectedRadius.opts.interactive).toBe(false);

      const selectedRadiusMarch = circleRecords.find((c) => c.opts?.className === 'felt-site-radius-march');
      expect(selectedRadiusMarch).toBeDefined();
      expect(selectedRadiusMarch.opts.pane).toBe('miniMapSelectedPane');
      expect(selectedRadiusMarch.opts.fill).toBe(false);
      expect(selectedRadiusMarch.opts.color).toBe('#ffffff');
      expect(selectedRadiusMarch.opts.dashArray).toBe('8 8');
      expect(selectedRadiusMarch.opts.interactive).toBe(false);

      // Polygoner tegnes størst først i miniMapPolygonPane
      const otherPolys = polygonRecords.filter((p) => p.opts?.className === 'felt-mini-map-site-poly');
      expect(otherPolys.length).toBe(2);
      expect(otherPolys[0].coords.length).toBe(3);
      expect(otherPolys[0].coords[0][0]).toBeCloseTo(59.79, 2); // Stort polygon først
      expect(otherPolys.every((p) => p.opts.pane === 'miniMapPolygonPane')).toBe(true);
      expect(otherPolys.every((p) => p.opts.weight === 1.5)).toBe(true);

      // Punktmarkører ligger øverst i miniMapPointPane
      const otherDots = circleMarkerRecords.filter((d) => d.opts?.className === 'felt-mini-map-site-dot');
      expect(otherDots.every((d) => d.opts.pane === 'miniMapPointPane')).toBe(true);
    } finally {
      delete window.L;
    }
  });

  it('skjuler kartknapp og Byt-knapp i lokalitetsnamnrada, brukar store SVG-kjønnssymbol med vanlig f, gjennomsiktig logo og 1,5 s oppstartssplash', () => {
    const css = fs.readFileSync(path.resolve(__dirname, '../../public/css/8-felt-layout.css'), 'utf-8');
    expect(css).toMatch(/body\.layout-tommel\.page-report\s+#loc-pinned\.loc-pinned,[\s\S]*?left:\s*50%;[\s\S]*?transform:\s*translateX\(-50%\);[\s\S]*?border-radius:\s*10px\s*!important;/);
    expect(css).toMatch(/body\.layout-tommel\.page-report\s+#loc-pinned\s+\.loc-pinned-name\s*\{[^}]*font-weight:\s*400\s*!important;[^}]*text-shadow:\s*none;/s);
    expect(css).toContain('.felt-site-pulse-ring.is-yellow::before');
    expect(css).toContain('.felt-site-dot-pulse');
    expect(css).toContain('.felt-site-radius-halo');
    expect(css).toContain('felt-site-sonar-yellow');
    expect(css).toContain('felt-site-shape-breathe-yellow');
    expect(css).toContain('felt-site-radius-halo-pulse-yellow');
    expect(css).toMatch(/\.felt-site-polygon-pulse\s*\{[^}]*2\.2s/);
    expect(css).toMatch(/\.felt-site-polygon-halo\s*\{[^}]*2\.2s/);
    expect(css).toMatch(/\.felt-site-polygon-march,[\s\S]*?\.felt-site-radius-march\s*\{[^}]*2\.2s[^}]*infinite/);
    expect(css).toMatch(/@keyframes felt-site-polygon-march\s*\{[\s\S]*?stroke-dashoffset:\s*16px;/);
    expect(css).toMatch(/body\.layout-tommel\.page-report\s+#loc-pinned\s+\.loc-pinned-map-btn[\s\S]*?display:\s*none\s*!important;/);
    expect(css).toMatch(/body\.layout-tommel\.page-report\s+#loc-pinned\s+\.loc-change-btn[\s\S]*?display:\s*none\s*!important;/);
    expect(css).toMatch(/\.felt-gender-svg[\s\S]*?stroke-width:\s*2\.5;/);
    expect(css).toMatch(/\.felt-quick-pill\.is-gender-pill\[data-felt-gender="Hann"\]\s+\.felt-gender-svg[\s\S]*?width:\s*21px;/);
    expect(css).toMatch(/\.felt-quick-pill\.is-gender-pill\[data-felt-gender="Hunnfarget"\]\s+\.felt-gender-f[\s\S]*?font-size:\s*16px;[\s\S]*?font-weight:\s*400;/);
    expect(css).toMatch(/\.felt-age-scroll\[data-mer-venstre\]\[data-mer-hoyre\][\s\S]*?mask-image:/);
    expect(css).toMatch(/\.felt-quick-pill,\s*\.felt-attr-btn\s*\{[^}]*height:\s*38px;/s);

    const compCss = fs.readFileSync(path.resolve(__dirname, '../../public/css/4-components.css'), 'utf-8');
    expect(compCss).toMatch(/\.app-logo-badge\s*\{[^}]*background:\s*transparent;/s);
    expect(compCss).toMatch(/body:not\(\.theme-light\)\s+\.app-logo-badge\s+img[\s\S]*?drop-shadow/);
    expect(compCss).toContain('.kryss-launch-splash');

    const indexHtml = fs.readFileSync(path.resolve(__dirname, '../../public/index.html'), 'utf-8');
    const arterHtml = fs.readFileSync(path.resolve(__dirname, '../../public/arter.html'), 'utf-8');
    const omHtml = fs.readFileSync(path.resolve(__dirname, '../../public/om.html'), 'utf-8');
    const manifestJson = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../public/manifest.json'), 'utf-8'));
    expect(manifestJson.background_color).toBe('#1a1a18');
    expect(indexHtml).toContain('src="/img/vipe-logo.png"');
    expect(arterHtml).toContain('src="/img/vipe-logo.png"');
    expect(omHtml).toContain('src="/img/vipe-logo.png"');
    expect(indexHtml).toContain('href="/icon-512.png"');
    expect(indexHtml).toContain('kryss-splash-preload');
    expect(indexHtml).toContain('340px');
    expect(indexHtml).toContain('1500');
    expect(indexHtml).toContain('scale(1.65)');
    expect(indexHtml).toContain('blur(12px)');
    expect(indexHtml).toContain('500ms');
    expect(indexHtml).toContain('display-mode: standalone');
    expect(arterHtml).toContain('href="/icon-512.png"');
    expect(arterHtml).toContain('kryss-splash-preload');
    expect(arterHtml).toContain('340px');
    expect(arterHtml).toContain('1500');
    expect(arterHtml).toContain('scale(1.65)');
    expect(arterHtml).toContain('blur(12px)');
    expect(arterHtml).toContain('500ms');
  });

  it('beholder gul farge (#eab308) på valgt privat lokalitet etter gjenåpning selv uten isMine på direkte coords', async () => {
    const circleMarkerMock = vi.fn(() => ({ addTo: vi.fn() }));
    window.L = {
      map: vi.fn(() => ({ setView: vi.fn(), invalidateSize: vi.fn() })),
      tileLayer: vi.fn(() => ({ addTo: vi.fn() })),
      layerGroup: vi.fn(() => ({ addTo: vi.fn(() => ({ clearLayers: vi.fn() })) })),
      circleMarker: circleMarkerMock,
      marker: vi.fn(() => ({ addTo: vi.fn() })),
      divIcon: vi.fn((opts) => opts),
      circle: vi.fn(() => ({ addTo: vi.fn() })),
      polygon: vi.fn(() => ({ addTo: vi.fn(() => ({ getBounds: vi.fn() })) })),
    };

    try {
      document.body.classList.add('layout-tommel', 'page-report');
      store['ao_tokens'] = JSON.stringify({ loginToken: 'tok', authCookie: 'cookie', userId: '42' });
      store['ao_private_sites'] = JSON.stringify({
        ts: Date.now(),
        sites: [{ id: 777, name: 'Heimehage', lat: 59.795, lon: 5.205, isMine: true, isPrivate: true }],
      });
      const dom = buildReportDom();
      dom.placeInput.value = 'Heimehage';
      const state = {
        observations: [],
        selectedSpecies: null,
        currentPlaceName: 'Heimehage',
        currentPlaceId: 777,
        // Simulerer gjenåpning der direct coords mangler isMine
        currentPlaceCoords: { lat: 59.795, lon: 5.205, acc: 25 },
      };

      initFeltLayout(state, dom, {});
      await Promise.resolve();
      await Promise.resolve();

      const mapCard = document.getElementById('felt-mini-map-card');
      expect(mapCard.dataset.siteColor).toBe('#eab308');
      expect(state.currentPlaceCoords.isMine).toBe(true);
      expect(circleMarkerMock).toHaveBeenLastCalledWith(
        [59.795, 5.205],
        expect.objectContaining({ fillColor: '#eab308' })
      );
    } finally {
      delete window.L;
    }
  });

  it('viser eigne private lokalitetar frå ao_private_sites og ao_egne_lokaliteter direkte i minikartet utan å opna hovudkartet fyrst', async () => {
    const circleMarkerRecords = [];
    const polygonRecords = [];
    const makeLayer = (records, coords, opts) => {
      const layer = {
        coords,
        opts,
        addTo: vi.fn(() => layer),
        bindTooltip: vi.fn(() => layer),
        getBounds: vi.fn(() => ({ _bounds: coords })),
        on: vi.fn(() => layer),
      };
      records.push(layer);
      return layer;
    };
    window.L = {
      map: vi.fn(() => ({ setView: vi.fn(), flyTo: vi.fn(), invalidateSize: vi.fn(), on: vi.fn() })),
      tileLayer: vi.fn(() => ({ addTo: vi.fn() })),
      layerGroup: vi.fn(() => ({ addTo: vi.fn(() => ({ clearLayers: vi.fn() })) })),
      circleMarker: vi.fn((coords, opts) => makeLayer(circleMarkerRecords, coords, opts)),
      marker: vi.fn(() => ({ addTo: vi.fn() })),
      divIcon: vi.fn((opts) => opts),
      circle: vi.fn(() => ({ addTo: vi.fn() })),
      polygon: vi.fn((coords, opts) => makeLayer(polygonRecords, coords, opts)),
    };

    try {
      document.body.classList.add('layout-tommel', 'page-report');
      store['ao_tokens'] = JSON.stringify({ loginToken: 'tok', authCookie: 'cookie', userId: '42' });
      // Simulerer fyrstegongs oppstart der ao_private_sites er tom før ensureAoPrivateSites hentar dei
      ensureAoPrivateSitesMock.mockImplementationOnce(async () => {
        store['ao_private_sites'] = JSON.stringify({
          ts: Date.now(),
          sites: [{ id: 888, name: 'Min private skog', lat: 59.798, lon: 5.208 }],
        });
        return true;
      });
      const dom = buildReportDom();
      dom.placeInput.value = 'Offentleg plass';
      const state = {
        observations: [],
        selectedSpecies: null,
        currentPlaceName: 'Offentleg plass',
        currentPlaceId: 100,
        currentPlaceCoords: { lat: 59.79, lon: 5.20 },
        currentAoSites: [{ id: 100, name: 'Offentleg plass', lat: 59.79, lon: 5.20 }],
      };

      initFeltLayout(state, dom, {});
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();

      // Eigen privat lokalitet blir henta via ensureAoPrivateSites og vist straks som gul prikk i minikartet
      expect(ensureAoPrivateSitesMock).toHaveBeenCalled();
      expect(
        circleMarkerRecords.some(
          (m) => m.opts?.className === 'felt-mini-map-site-dot' && m.opts?.fillColor === '#eab308'
        )
      ).toBe(true);

      // Når bakgrunnshenting frå AO leverer polygon for eigen privat lokalitet, blir det teikna med ein gong
      window.dispatchEvent(
        new CustomEvent('ao_egne_lokaliteter', {
          detail: {
            sites: [
              {
                id: 999,
                name: 'Mitt private polygon',
                lat: 59.796,
                lon: 5.204,
                isPrivate: true,
                raw: {
                  isPrivate: true,
                  isPolygon: true,
                  polygonCoordinates: [
                    [5.203, 59.795],
                    [5.205, 59.795],
                    [5.205, 59.797],
                  ],
                },
              },
            ],
          },
        })
      );

      expect(
        polygonRecords.some(
          (p) => p.opts?.className === 'felt-mini-map-site-poly' && p.opts?.fillColor === '#eab308'
        )
      ).toBe(true);
    } finally {
      delete window.L;
    }
  });

  it('fjernar sletta privat lokalitet frå minikartet og state.currentAoSites straks ved ao:private-sites-updated', async () => {
    const circleMarkerRecords = [];
    const allSitesLayer = {
      clearLayers: vi.fn(() => {
        for (let i = circleMarkerRecords.length - 1; i >= 0; i--) {
          if (circleMarkerRecords[i].addedTo === allSitesLayer) circleMarkerRecords.splice(i, 1);
        }
      }),
    };
    allSitesLayer.addTo = vi.fn(() => allSitesLayer);
    const otherLayer = { clearLayers: vi.fn() };
    otherLayer.addTo = vi.fn(() => otherLayer);
    let lgIdx = 0;
    const mapMock = {
      setView: vi.fn().mockReturnThis(),
      getCenter: () => ({ lat: 59.79, lng: 5.20 }),
      getZoom: () => 15,
      getBounds: () => ({ getNorth: () => 59.82, getSouth: () => 59.76, getEast: () => 5.24, getWest: () => 5.16 }),
      on: vi.fn(),
      off: vi.fn(),
      invalidateSize: vi.fn(),
      createPane: vi.fn(() => ({ style: {} })),
      removeLayer: vi.fn(),
    };
    window.L = {
      map: vi.fn(() => mapMock),
      tileLayer: vi.fn(() => ({ addTo: vi.fn() })),
      layerGroup: vi.fn(() => {
        lgIdx += 1;
        return lgIdx === 1 ? allSitesLayer : otherLayer;
      }),
      circleMarker: vi.fn((ll, opts) => {
        const rec = { ll, opts, addedTo: null };
        const m = {
          addTo: vi.fn((target) => { rec.addedTo = target; circleMarkerRecords.push(rec); return m; }),
          bindTooltip: vi.fn(() => m),
          on: vi.fn(() => m),
        };
        return m;
      }),
      circle: vi.fn(() => ({ addTo: vi.fn().mockReturnThis(), bindTooltip: vi.fn().mockReturnThis(), on: vi.fn().mockReturnThis() })),
      polygon: vi.fn(() => ({ addTo: vi.fn().mockReturnThis(), bindTooltip: vi.fn().mockReturnThis(), on: vi.fn().mockReturnThis() })),
      marker: vi.fn(() => ({ addTo: vi.fn().mockReturnThis(), bindTooltip: vi.fn().mockReturnThis(), on: vi.fn().mockReturnThis() })),
      divIcon: vi.fn((opts) => opts),
    };

    try {
      document.body.classList.add('layout-tommel', 'page-report');
      store['ao_tokens'] = JSON.stringify({ ao3Cookies: { s: 'ok' }, ao3UserId: '17' });
      store['ao_private_sites'] = JSON.stringify({
        ts: Date.now(),
        sites: [{ id: 889, name: 'Sletta privat skog', lat: 59.799, lon: 5.209, isMine: true, isPrivate: true }],
      });
      const dom = buildReportDom();
      dom.placeInput.value = 'Offentleg plass';
      const state = {
        observations: [],
        selectedSpecies: null,
        currentPlaceName: 'Offentleg plass',
        currentPlaceId: 100,
        currentPlaceCoords: { lat: 59.79, lon: 5.20 },
        currentAoSites: [
          { id: 100, name: 'Offentleg plass', lat: 59.79, lon: 5.20 },
          { id: 889, name: 'Sletta privat skog', lat: 59.799, lon: 5.209, isMine: true, isPrivate: true },
        ],
      };

      initFeltLayout(state, dom, {});
      await new Promise((r) => setTimeout(r, 0));
      expect(
        circleMarkerRecords.some((m) => m.addedTo === allSitesLayer && m.opts?.className === 'felt-mini-map-site-dot' && m.opts?.fillColor === '#eab308')
      ).toBe(true);

      // Slett den private lokaliteten og send ao:private-sites-updated
      circleMarkerRecords.length = 0;
      allSitesLayer.clearLayers.mockClear();
      store['ao_private_sites'] = JSON.stringify({ ts: Date.now(), sites: [] });
      window.dispatchEvent(new CustomEvent('ao:private-sites-updated', { detail: { sites: [], via: 'ao3', deletedIds: ['889'] } })); expect(allSitesLayer.clearLayers).toHaveBeenCalled();
      expect(state.currentAoSites.some((s) => s.id === 889)).toBe(false);
      expect(
        circleMarkerRecords.filter((m) => m.addedTo === allSitesLayer && m.opts?.className === 'felt-mini-map-site-dot' && m.opts?.fillColor === '#eab308')
      ).toEqual([]);
    } finally {
      delete window.L;
    }
  });

  it('nullstiller aktivt valt privat lokalitet (placeId > 0) når han er sletta på AO, utan å røra ålmenne eller usende (placeId < 0)', async () => {
    const siteLayerGroup = { clearLayers: vi.fn() };
    siteLayerGroup.addTo = vi.fn(() => siteLayerGroup);
    const otherLayerGroup = { clearLayers: vi.fn() };
    otherLayerGroup.addTo = vi.fn(() => otherLayerGroup);
    let lgIdx = 0;
    const mapMock = {
      setView: vi.fn().mockReturnThis(),
      getCenter: () => ({ lat: 59.79, lng: 5.20 }),
      getZoom: () => 15,
      getBounds: () => ({ getNorth: () => 59.82, getSouth: () => 59.76, getEast: () => 5.24, getWest: () => 5.16 }),
      on: vi.fn(),
      off: vi.fn(),
      invalidateSize: vi.fn(),
      createPane: vi.fn(() => ({ style: {} })),
      removeLayer: vi.fn(),
    };
    window.L = {
      map: vi.fn(() => mapMock),
      tileLayer: vi.fn(() => ({ addTo: vi.fn() })),
      layerGroup: vi.fn(() => {
        lgIdx += 1;
        return lgIdx === 2 ? siteLayerGroup : otherLayerGroup;
      }),
      circleMarker: vi.fn(() => ({ addTo: vi.fn().mockReturnThis(), bindTooltip: vi.fn().mockReturnThis(), on: vi.fn().mockReturnThis() })),
      circle: vi.fn(() => ({ addTo: vi.fn().mockReturnThis(), bindTooltip: vi.fn().mockReturnThis(), on: vi.fn().mockReturnThis() })),
      polygon: vi.fn(() => ({ addTo: vi.fn().mockReturnThis(), bindTooltip: vi.fn().mockReturnThis(), on: vi.fn().mockReturnThis() })),
      marker: vi.fn(() => ({ addTo: vi.fn().mockReturnThis(), bindTooltip: vi.fn().mockReturnThis(), on: vi.fn().mockReturnThis() })),
      divIcon: vi.fn((opts) => opts),
    };

    try {
      document.body.classList.add('layout-tommel', 'page-report');
      store['ao_tokens'] = JSON.stringify({ ao3Cookies: { s: 'ok' }, ao3UserId: '17' });
      store['ao_private_sites'] = JSON.stringify({
        ts: Date.now(),
        sites: [{ id: 888, name: 'Sletta privat skog', lat: 59.798, lon: 5.208, isMine: true, isPrivate: true }],
      });
      const dom = buildReportDom();
      dom.placeInput.value = 'Sletta privat skog';
      const saveStateMock = vi.fn();
      const state = {
        observations: [],
        selectedSpecies: null,
        currentPlaceName: 'Sletta privat skog',
        currentPlaceId: 888,
        currentPlaceCoords: { lat: 59.798, lon: 5.208, isMine: true, isPrivate: true, _placeId: '888', _placeName: 'sletta privat skog' },
        currentAoSites: [{ id: 888, name: 'Sletta privat skog', lat: 59.798, lon: 5.208, isMine: true, isPrivate: true }],
      };

      initFeltLayout(state, dom, { saveState: saveStateMock });
      await Promise.resolve();
      await Promise.resolve();

      // 1. Sletta privat lokalitet blir nullstilt ved synk
      siteLayerGroup.clearLayers.mockClear();
      saveStateMock.mockClear();
      store['ao_private_sites'] = JSON.stringify({ ts: Date.now(), sites: [] });
      window.dispatchEvent(new CustomEvent('ao:private-sites-updated', {
        detail: { sites: [], via: 'ao3', deletedIds: ['888'] },
      }));

      expect(state.currentPlaceId).toBeNull();
      expect(state.currentPlaceName).toBe('');
      expect(state.currentPlaceCoords).toBeNull();
      expect(dom.placeInput.value).toBe('');
      expect(siteLayerGroup.clearLayers).toHaveBeenCalled();
      expect(saveStateMock).toHaveBeenCalled();

      // 2. Ålmenn lokalitet (ikkje privat) blir IKKJE nullstilt
      saveStateMock.mockClear();
      state.currentPlaceName = 'Offentleg plass';
      state.currentPlaceId = 100;
      state.currentPlaceCoords = { lat: 59.79, lon: 5.20, isMine: false, isPrivate: false };
      dom.placeInput.value = 'Offentleg plass';
      window.dispatchEvent(new CustomEvent('ao:private-sites-updated', {
        detail: { sites: [], via: 'ao3', deletedIds: [] },
      }));
      expect(state.currentPlaceId).toBe(100);
      expect(dom.placeInput.value).toBe('Offentleg plass');
      expect(saveStateMock).not.toHaveBeenCalled();

      // 3. Usend lokal lokalitet (placeId < 0) blir IKKJE nullstilt
      state.currentPlaceName = 'Usend stad';
      state.currentPlaceId = -1700000111;
      state.currentPlaceCoords = { lat: 59.80, lon: 5.21, isMine: true, isPrivate: true };
      dom.placeInput.value = 'Usend stad';
      window.dispatchEvent(new CustomEvent('ao:private-sites-updated', {
        detail: { sites: [], via: 'ao3', deletedIds: [] },
      }));
      expect(state.currentPlaceId).toBe(-1700000111);
      expect(dom.placeInput.value).toBe('Usend stad');
      expect(saveStateMock).not.toHaveBeenCalled();
    } finally {
      delete window.L;
    }
  });

  it('lagrar gjeldande sentrering og zoom frå minikartet i appState.miniMapView når ein panorerer og opnar fullskjermkartet', async () => {
    const handlers = {};
    let currentCenter = { lat: 59.79, lng: 5.20 };
    let currentZoom = 15;
    window.L = {
      map: vi.fn(() => ({
        setView: vi.fn((coords, z) => {
          currentCenter = { lat: coords[0], lng: coords[1] };
          if (typeof z === 'number') currentZoom = z;
        }),
        flyTo: vi.fn((coords, z) => {
          currentCenter = { lat: coords[0], lng: coords[1] };
          if (typeof z === 'number') currentZoom = z;
        }),
        getCenter: vi.fn(() => currentCenter),
        getZoom: vi.fn(() => currentZoom),
        invalidateSize: vi.fn(),
        on: vi.fn((evt, cb) => { handlers[evt] = cb; }),
      })),
      tileLayer: vi.fn(() => ({ addTo: vi.fn() })),
      layerGroup: vi.fn(() => ({ addTo: vi.fn(() => ({ clearLayers: vi.fn() })) })),
      circleMarker: vi.fn(() => ({ addTo: vi.fn() })),
      marker: vi.fn(() => ({ addTo: vi.fn() })),
      divIcon: vi.fn((opts) => opts),
      circle: vi.fn(() => ({ addTo: vi.fn() })),
      polygon: vi.fn(() => ({ addTo: vi.fn(() => ({ getBounds: vi.fn() })) })),
    };

    try {
      document.body.classList.add('layout-tommel', 'page-report');
      const dom = buildReportDom();
      dom.placeInput.value = 'Svortland';
      const state = {
        observations: [],
        selectedSpecies: null,
        currentPlaceName: 'Svortland',
        currentPlaceCoords: { lat: 59.79, lon: 5.20 },
        currentPosition: { lat: 60.40, lon: 5.33, accuracy: 10, isFallback: false },
      };

      initFeltLayout(state, dom, {});
      await Promise.resolve();
      await Promise.resolve();

      // Brukaren panorerer og zoomar minikartet manuelt til eit anna område enn GPS
      currentCenter = { lat: 59.81234, lng: 5.24567 };
      currentZoom = 14;
      handlers.moveend?.();
      handlers.zoomend?.();

      const expandBtn = document.getElementById('felt-mini-map-expand');
      expandBtn.click();

      expect(state.miniMapView).toEqual({
        lat: 59.81234,
        lon: 5.24567,
        zoom: 14,
      });
    } finally {
      delete window.L;
    }
  });

  it('sentrerer minikartet på same plass og zoom som fullskjermkartet ved retur (kald innlasting) og vernar mot posisjonshopp til ny lokalitet blir vald', async () => {
    const setViewMock = vi.fn();
    const mapMock = vi.fn(() => ({
      setView: setViewMock,
      flyTo: vi.fn(),
      getCenter: vi.fn(() => ({ lat: 60.3913, lng: 5.3221 })),
      getZoom: vi.fn(() => 14),
      invalidateSize: vi.fn(),
      on: vi.fn(),
    }));
    window.L = {
      map: mapMock,
      tileLayer: vi.fn(() => ({ addTo: vi.fn() })),
      layerGroup: vi.fn(() => ({ addTo: vi.fn(() => ({ clearLayers: vi.fn() })) })),
      circleMarker: vi.fn(() => ({ addTo: vi.fn() })),
      marker: vi.fn(() => ({ addTo: vi.fn() })),
      divIcon: vi.fn((opts) => opts),
      circle: vi.fn(() => ({ addTo: vi.fn() })),
      polygon: vi.fn(() => ({ addTo: vi.fn(() => ({ getBounds: vi.fn() })) })),
    };

    try {
      localStorage.setItem('mapReturnView_v1', JSON.stringify({ lat: 60.3913, lon: 5.3221, zoom: 14 }));
      document.body.classList.add('layout-tommel', 'page-report');
      const dom = buildReportDom();
      dom.placeInput.value = 'Svortland';
      const state = {
        observations: [],
        selectedSpecies: null,
        currentPlaceName: 'Svortland',
        currentPlaceId: 42,
        currentPlaceCoords: { lat: 59.7912, lon: 5.2045 },
        currentPosition: { lat: 59.79, lon: 5.20, accuracy: 10, isFallback: false },
      };

      initFeltLayout(state, dom, {});
      await Promise.resolve();
      await Promise.resolve();

      // Returvisninga skal vera konsumert éin gong frå localStorage
      expect(localStorage.getItem('mapReturnView_v1')).toBeNull();

      // Minikartet skal opna på fullskjermkartet sin posisjon og zoom (Bergen), ikkje Svortland
      expect(mapMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          center: [60.3913, 5.3221],
          zoom: 14,
        }),
      );
      expect(setViewMock).toHaveBeenLastCalledWith([60.3913, 5.3221], 14, { animate: false });
      expect(state.miniMapView).toEqual({ lat: 60.3913, lon: 5.3221, zoom: 14 });

      const mapCard = document.getElementById('felt-mini-map-card');
      expect(mapCard.dataset.centerLat).toBe('60.39130');
      expect(mapCard.dataset.centerLon).toBe('5.32210');
      expect(mapCard.dataset.zoom).toBe('14');

      // Ei bakgrunnsoppdatering av GPS skal ikkje riva minikartet bort frå fullskjermkartet sin stad
      setViewMock.mockClear();
      state.currentPosition = { lat: 59.795, lon: 5.209, accuracy: 8, isFallback: false };
      document.dispatchEvent(new CustomEvent('lokalitet:posisjon-oppdatert'));
      expect(setViewMock).not.toHaveBeenCalled();

      // Når brukaren derimot vel ein ny lokalitet, skal minikartet sentrera på den
      state.currentPlaceName = 'Bliamonumentet';
      state.currentPlaceId = 99;
      state.currentPlaceCoords = { lat: 59.8123, lon: 5.1889 };
      dom.placeInput.value = 'Bliamonumentet';
      document.dispatchEvent(new CustomEvent('lokalitet:valgt', { detail: { suppressAutoKb: true } }));
      expect(setViewMock).toHaveBeenLastCalledWith([59.8123, 5.1889], 15, { animate: false });
    } finally {
      localStorage.removeItem('mapReturnView_v1');
      delete window.L;
    }
  });

  it('sentrerer minikartet på fullskjermkartet sin plass ved bfcache-retur (pageshow)', async () => {
    const setViewMock = vi.fn();
    let currentCenter = { lat: 59.7912, lng: 5.2045 };
    let currentZoom = 15;
    window.L = {
      map: vi.fn(() => ({
        setView: setViewMock.mockImplementation((coords, z) => {
          currentCenter = { lat: coords[0], lng: coords[1] };
          if (typeof z === 'number') currentZoom = z;
        }),
        flyTo: vi.fn(),
        getCenter: vi.fn(() => currentCenter),
        getZoom: vi.fn(() => currentZoom),
        invalidateSize: vi.fn(),
        on: vi.fn(),
      })),
      tileLayer: vi.fn(() => ({ addTo: vi.fn() })),
      layerGroup: vi.fn(() => ({ addTo: vi.fn(() => ({ clearLayers: vi.fn() })) })),
      circleMarker: vi.fn(() => ({ addTo: vi.fn() })),
      marker: vi.fn(() => ({ addTo: vi.fn() })),
      divIcon: vi.fn((opts) => opts),
      circle: vi.fn(() => ({ addTo: vi.fn() })),
      polygon: vi.fn(() => ({ addTo: vi.fn(() => ({ getBounds: vi.fn() })) })),
    };

    try {
      document.body.classList.add('layout-tommel', 'page-report');
      const dom = buildReportDom();
      dom.placeInput.value = 'Svortland';
      const state = {
        observations: [],
        selectedSpecies: null,
        currentPlaceName: 'Svortland',
        currentPlaceId: 42,
        currentPlaceCoords: { lat: 59.7912, lon: 5.2045 },
      };

      initFeltLayout(state, dom, {});
      await Promise.resolve();
      await Promise.resolve();

      // Brukaren kjem tilbake frå fullskjermkartet via nettlesar-tilbake (bfcache)
      setViewMock.mockClear();
      localStorage.setItem('mapReturnView_v1', JSON.stringify({ lat: 60.4123, lon: 5.3456, zoom: 13 }));
      window.dispatchEvent(new Event('pageshow'));

      expect(localStorage.getItem('mapReturnView_v1')).toBeNull();
      expect(setViewMock).toHaveBeenLastCalledWith([60.4123, 5.3456], 13, { animate: false });
      expect(state.miniMapView).toEqual({ lat: 60.4123, lon: 5.3456, zoom: 13 });
    } finally {
      localStorage.removeItem('mapReturnView_v1');
      delete window.L;
    }
  });

  it('holder registreringssiden smal (maks 460 px) for mobilbruk i én kolonne uten oppdeling i flere kolonner', () => {
    const feltCss = fs.readFileSync(path.resolve(__dirname, '../../public/css/8-felt-layout.css'), 'utf-8');
    const pageCss = fs.readFileSync(path.resolve(__dirname, '../../public/css/7-page-specific.css'), 'utf-8');
    const indexHtml = fs.readFileSync(path.resolve(__dirname, '../../public/index.html'), 'utf-8');
    const arterHtml = fs.readFileSync(path.resolve(__dirname, '../../public/arter.html'), 'utf-8');

    expect(feltCss).toMatch(/body\.layout-tommel\.page-report\s+\.shell\.shell-main\s*\{[\s\S]*?max-width:\s*460px\s*!important;/);
    expect(feltCss).toMatch(/\.felt-bottom-nav\s*\{[\s\S]*?max-width:\s*460px;/);
    expect(feltCss).toMatch(/\.felt-sheet\s*\{[\s\S]*?max-width:\s*460px;/);
    expect(feltCss).not.toMatch(/@media\s*\(min-width:\s*900px\)/);

    expect(pageCss).toMatch(/\.shell\.shell-main\s*\{[\s\S]*?max-width:\s*460px;/);
    expect(pageCss).not.toMatch(/@media\s*\(min-width:\s*880px\)/);
    expect(pageCss).not.toMatch(/grid-template-columns:\s*minmax\(var\(--min-input-col\)/);

    expect(indexHtml).not.toContain('plasserSendInn');
    expect(arterHtml).not.toContain('plasserSendInn');
  });

  it('speglvender knappane i minikartet og botnrada i venstrehandsmodus', () => {
    const feltCss = fs.readFileSync(path.resolve(__dirname, '../../public/css/8-felt-layout.css'), 'utf-8');

    expect(feltCss).toMatch(
      /body\.layout-tommel\.page-report\[data-hand="left"\]\s+\.felt-mini-map-zoom-row\s*\{[\s\S]*?flex-direction:\s*row-reverse;/
    );
    expect(feltCss).toMatch(
      /body\.layout-tommel\.page-report\[data-hand="left"\]\s+\.felt-bottom-nav\s*>\s*:nth-child\(1\)\s*\{\s*order:\s*4;\s*\}/
    );
    expect(feltCss).toMatch(
      /body\.layout-tommel\.page-report\[data-hand="left"\]\s+\.felt-bottom-nav\s*>\s*:nth-child\(2\)\s*\{\s*order:\s*3;\s*\}/
    );
    expect(feltCss).toMatch(
      /body\.layout-tommel\.page-report\[data-hand="left"\]\s+\.felt-bottom-nav\s*>\s*:nth-child\(3\)\s*\{\s*order:\s*2;\s*\}/
    );
    expect(feltCss).toMatch(
      /body\.layout-tommel\.page-report\[data-hand="left"\]\s+\.felt-bottom-nav\s*>\s*:nth-child\(4\)\s*\{\s*order:\s*1;\s*\}/
    );
    expect(feltCss).toMatch(
      /body\.layout-tommel\.page-report\[data-hand="left"\]\s+\.felt-count-presets\s*>\s*:nth-child\(1\)\s*\{\s*order:\s*4;\s*\}/
    );
    expect(feltCss).toMatch(
      /body\.layout-tommel\.page-report\[data-hand="left"\]\s+\.felt-count-presets\s*>\s*:nth-child\(2\)\s*\{\s*order:\s*3;\s*\}/
    );
    expect(feltCss).toMatch(
      /body\.layout-tommel\.page-report\[data-hand="left"\]\s+\.felt-count-presets\s*>\s*:nth-child\(3\)\s*\{\s*order:\s*2;\s*\}/
    );
    expect(feltCss).toMatch(
      /body\.layout-tommel\.page-report\[data-hand="left"\]\s+\.felt-count-presets\s*>\s*:nth-child\(4\)\s*\{\s*order:\s*1;\s*\}/
    );
  });
});

function buildMammalReportDom() {
  document.body.innerHTML = `
    <div class="shell shell-main">
      <div class="card">
        <div class="header-actions">
          <a href="/" class="species-group-toggle is-non-bird" aria-label="Bytt til fugl">🦌</a>
        </div>
        <div class="tablet-layout">
          <div class="tablet-input-column">
            <fieldset class="section-lokasjon">
              <input id="place" type="text" value="Skogteigen min" />
            </fieldset>
            <div id="loc-pinned">
              <button type="button" id="loc-pinned-label">
                <span id="loc-pinned-name">Skogteigen min</span>
              </button>
              <button type="button" id="loc-pinned-map-btn">🗺️</button>
              <button type="button" id="loc-change-btn">Bytt</button>
            </div>
            <fieldset class="section-observasjon">
              <div id="art-antall-row">
                <div>
                  <div class="input-wrap">
                    <span class="search-icon">🔍</span>
                    <input id="search" type="text" value="" />
                    <button type="button" class="tale-knapp"></button>
                  </div>
                </div>
                <div>
                  <input id="count" type="number" value="1" />
                </div>
              </div>
              <div id="results" class="results"></div>
              <input id="count-estimated" type="checkbox" />
              <input id="count-unknown" type="checkbox" />
              <input id="include-subtaxa" type="checkbox" />
              <select id="age">
                <option value="">Ikkje oppgjeve</option>
                <option value="Årsunge">Årsunge</option>
                <option value="Fjorårsunge">Fjorårsunge</option>
                <option value="Voksen">Vaksen</option>
              </select>
              <select id="gender">
                <option value="">Ikkje oppgjeve</option>
                <option value="Hann">Hann</option>
                <option value="Hunn">Hunn</option>
                <option value="I par">I par</option>
              </select>
              <div id="group-extra-fields-row">
                <select id="unit">
                  <option value="">Individer</option>
                  <option value="3">Spor</option>
                  <option value="4">Ekskrementer</option>
                  <option value="5">Bol/hi</option>
                </select>
                <select id="discovery-method">
                  <option value="">Ikkje oppgjeve</option>
                  <option value="1">Sett direkte</option>
                  <option value="2">Viltkamera</option>
                  <option value="3">Trafikkdrept</option>
                </select>
              </div>
              <select id="activity" disabled>
                <option value="">Ikkje oppgjeve</option>
                <option value="30" data-canonical-label="Svømmende">Svømmende</option>
                <option value="31" data-canonical-label="Hvilende">Hvilende</option>
                <option value="32" data-canonical-label="Næringssøkende">Næringssøkende</option>
                <option value="33" data-canonical-label="Forbipasserende">Forbipasserende</option>
                <option value="34" data-canonical-label="Stasjonær">Stasjonær</option>
              </select>
              <button type="button" id="activity-submit" disabled></button>
              <button type="button" id="extra-fields-open-btn"></button>
              <button type="button" id="medobs-open-btn"></button>
            </fieldset>
          </div>
          <div class="tablet-list-column">
            <fieldset class="section-liste">
              <legend>③ Lista di</legend>
              <div id="obs-list"></div>
            </fieldset>
            <fieldset class="section-handlinger">
              <button type="button" id="ao-direct-btn">Send</button>
            </fieldset>
            <div class="clear-wrap">
              <button type="button" id="clear-btn">Tøm</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;

  return {
    placeInput: document.getElementById('place'),
    input: document.getElementById('search'),
    countInput: document.getElementById('count'),
    countEstimatedCheckbox: document.getElementById('count-estimated'),
    countUnknownCheckbox: document.getElementById('count-unknown'),
    ageSelect: document.getElementById('age'),
    genderSelect: document.getElementById('gender'),
    unitSelect: document.getElementById('unit'),
    discoveryMethodSelect: document.getElementById('discovery-method'),
    activitySelect: document.getElementById('activity'),
    activitySubmitBtn: document.getElementById('activity-submit'),
    obsListEl: document.getElementById('obs-list'),
  };
}

describe('pattedyr i tommelmodus (speciesGroupId = 11)', () => {
  beforeEach(() => {
    for (const k of Object.keys(store)) delete store[k];
    document.body.className = '';
    delete document.body.dataset.hand;
    document.body.innerHTML = '';
    vi.clearAllMocks();
    fetchAoSitesMock.mockResolvedValue([]);
    ensureAoPrivateSitesMock.mockResolvedValue([]);
    loadSpeciesGroupListsMock.mockResolvedValue({ activities: [] });
  });

  it('viser pattedyralder (Årsunge, Fjorårsunge, Vaksen) uten fugle-koder og skjuler Hunnfarget blant kjønnspiller', () => {
    document.body.classList.add('layout-tommel', 'page-report');
    const dom = buildMammalReportDom();
    const state = {
      observations: [],
      selectedSpecies: { taxonName: 'Elg', nynorsk: 'elg', speciesGroupId: '11' },
      speciesGroupId: '11',
      currentPlaceName: 'Skogteigen min',
      currentPlaceId: 501,
    };

    initFeltLayout(state, dom, { getSpeciesGroup: () => '11' });

    const ageScroll = document.getElementById('felt-age-scroll');
    expect(ageScroll.classList.contains('is-word-ages')).toBe(true);
    const ageValues = Array.from(ageScroll.querySelectorAll('[data-felt-age]')).map((b) => b.dataset.feltAge);
    expect(ageValues).toEqual(['Årsunge', 'Fjorårsunge', 'Voksen']);
    expect(ageValues).not.toContain('1K');

    // Klikk på Årsunge velger verdien i #age og klikk igjen tømmer den
    const aarsungeBtn = ageScroll.querySelector('[data-felt-age="Årsunge"]');
    aarsungeBtn.click();
    expect(dom.ageSelect.value).toBe('Årsunge');
    expect(aarsungeBtn.classList.contains('is-active')).toBe(true);
    aarsungeBtn.click();
    expect(dom.ageSelect.value).toBe('');

    // Kjønnspiller: kun Hann, Hunn og I par synlige (Hunnfarget skjult), data-gender-count="3"
    const genderGroup = document.getElementById('felt-gender-group');
    expect(genderGroup.dataset.genderCount).toBe('3');
    const visibleGenders = Array.from(genderGroup.querySelectorAll('[data-felt-gender]'))
      .filter((b) => !b.hidden)
      .map((b) => b.dataset.feltGender);
    expect(visibleGenders).toEqual(['Hann', 'Hunn', 'I par']);
    expect(genderGroup.querySelector('[data-felt-gender="Hunnfarget"]').hidden).toBe(true);
  });

  it('viser Enhet og Metode for pattedyr, lar bruker velge i bunnark og skjuler raden for fugl', () => {
    // 1. Fugl: raden skal være skjult
    document.body.classList.add('layout-tommel', 'page-report');
    const birdDom = buildReportDom();
    initFeltLayout({ observations: [], selectedSpecies: null }, birdDom, {});
    expect(document.getElementById('felt-group-extra-row').hidden).toBe(true);

    // 2. Pattedyr: raden vises med Enhet og Metode
    document.body.innerHTML = '';
    const dom = buildMammalReportDom();
    const state = {
      observations: [],
      selectedSpecies: { taxonName: 'Rådyr', nynorsk: 'rådyr', speciesGroupId: '11' },
      speciesGroupId: '11',
      currentPlaceName: 'Skogteigen min',
      currentPlaceId: 501,
    };

    initFeltLayout(state, dom, { getSpeciesGroup: () => '11' });

    const extraRow = document.getElementById('felt-group-extra-row');
    const unitBtn = document.getElementById('felt-btn-unit');
    const methodBtn = document.getElementById('felt-btn-method');
    expect(extraRow.hidden).toBe(false);
    expect(unitBtn.hidden).toBe(false);
    expect(methodBtn.hidden).toBe(false);
    expect(unitBtn.classList.contains('has-value')).toBe(false);
    expect(methodBtn.classList.contains('has-value')).toBe(false);

    // Åpne Enhet-ark og velg Bol/hi (value="5")
    unitBtn.click();
    const unitOptions = Array.from(document.querySelectorAll('#felt-sheet-body .felt-option-btn'));
    const bolBtn = unitOptions.find((b) => b.textContent.includes('Bol/hi'));
    expect(bolBtn).toBeTruthy();
    bolBtn.click();
    expect(dom.unitSelect.value).toBe('5');
    expect(unitBtn.classList.contains('has-value')).toBe(true);
    expect(unitBtn.textContent).toContain('Bol/hi');

    // Åpne Metode-ark og velg Viltkamera (value="2")
    methodBtn.click();
    const methodOptions = Array.from(document.querySelectorAll('#felt-sheet-body .felt-option-btn'));
    const kameraBtn = methodOptions.find((b) => b.textContent.includes('Viltkamera'));
    expect(kameraBtn).toBeTruthy();
    kameraBtn.click();
    expect(dom.discoveryMethodSelect.value).toBe('2');
    expect(methodBtn.classList.contains('has-value')).toBe(true);
    expect(methodBtn.textContent).toContain('Viltkamera');

    // Nullstilling etter registrering rydder has-value
    dom.unitSelect.value = '';
    dom.discoveryMethodSelect.value = '';
    document.dispatchEvent(new CustomEvent('obs:extra-felt-nullstilt'));
    expect(unitBtn.classList.contains('has-value')).toBe(false);
    expect(methodBtn.classList.contains('has-value')).toBe(false);
  });

  it('bruker pattedyr-aktivitetspiller, lagrer med doCommit og henter fra loadSpeciesGroupLists ved tomt valg', async () => {
    document.body.classList.add('layout-tommel', 'page-report');
    const dom = buildMammalReportDom();
    dom.activitySelect.disabled = false;
    const doCommit = vi.fn();
    const state = {
      observations: [],
      selectedSpecies: { taxonName: 'Rødrev', nynorsk: 'raudrev', speciesGroupId: '11' },
      speciesGroupId: '11',
      currentPlaceName: 'Skogteigen min',
      currentPlaceId: 501,
    };

    const api = initFeltLayout(state, dom, {
      getSpeciesGroup: () => '11',
      doCommit,
    });

    const pills = Array.from(document.querySelectorAll('#felt-activity-grid .felt-act-btn'));
    expect(pills.length).toBeGreaterThan(0);
    const mammalDefaults = loadActivityPills('11');
    expect(pills.map((p) => p.dataset.feltActNb)).toEqual(mammalDefaults.map((p) => p.label));

    // Klikk på aktivitetspille velger i #activity og kaller doCommit
    const targetPill = pills.find((p) => p.dataset.feltActNb === 'Hvilende');
    expect(targetPill).toBeTruthy();
    targetPill.click();
    expect(dom.activitySelect.value).toBe('31');
    expect(doCommit).toHaveBeenCalledTimes(1);

    // Når #activity er tom, bruker Flere-arket loadSpeciesGroupLists('11') og ikke fugle-loadActivities
    dom.activitySelect.innerHTML = '<option value="">Ikkje oppgjeve</option>';
    loadSpeciesGroupListsMock.mockResolvedValueOnce({
      activities: [
        { value: '80', label: 'Drektig hunn' },
        { value: '85', label: 'Hunn med unge(r)' },
      ],
    });
    api.openActivitiesSheet();
    await Promise.resolve();
    await Promise.resolve();
    expect(loadSpeciesGroupListsMock).toHaveBeenCalledWith('11');
    expect(loadActivitiesMock).not.toHaveBeenCalled();
    expect(document.getElementById('felt-sheet-body').textContent).toContain('Drektig ho');
  });

  it('viser kun egne private lokaliteter på minikartet, bruker gul farge, henter aldri offentlige AO-lokaliteter og lagrer private koordinater', async () => {
    // 1. storage.js lagrer og henter koordinater for privat lokalitet
    saveCurrentPrivatePlace('Skogteigen min', 501, { lat: 59.85, lon: 5.31, acc: 100 });
    const restoredPrivate = loadCurrentPrivatePlace();
    expect(restoredPrivate).toMatchObject({
      placeName: 'Skogteigen min',
      placeId: 501,
      coords: { lat: 59.85, lon: 5.31, acc: 100, isMine: true, isPrivate: true },
    });

    const activeLayersByGroup = [];
    const makeLayer = (coords, opts) => {
      const layer = {
        coords,
        opts,
        addTo: vi.fn((group) => {
          if (group && Array.isArray(group._layers)) group._layers.push(layer);
          return layer;
        }),
        bindTooltip: vi.fn(() => layer),
        on: vi.fn(() => layer),
      };
      return layer;
    };
    window.L = {
      map: vi.fn(() => ({
        setView: vi.fn(),
        flyTo: vi.fn(),
        fitBounds: vi.fn(),
        invalidateSize: vi.fn(),
        removeLayer: vi.fn(),
        on: vi.fn(),
      })),
      tileLayer: vi.fn(() => ({ addTo: vi.fn() })),
      layerGroup: vi.fn(() => {
        const grp = {
          _layers: [],
          clearLayers: vi.fn(() => { grp._layers.length = 0; }),
          addTo: vi.fn(() => grp),
        };
        activeLayersByGroup.push(grp);
        return grp;
      }),
      circleMarker: vi.fn((coords, opts) => makeLayer(coords, opts)),
      polygon: vi.fn(() => ({ addTo: vi.fn(() => ({ getBounds: vi.fn() })), bindTooltip: vi.fn(), on: vi.fn() })),
      marker: vi.fn(() => ({ addTo: vi.fn() })),
      divIcon: vi.fn((opts) => opts),
      circle: vi.fn(() => ({ addTo: vi.fn(), bindTooltip: vi.fn(), on: vi.fn() })),
    };

    try {
      document.body.classList.add('layout-tommel', 'page-report');
      const dom = buildMammalReportDom();
      dom.placeInput.value = '';
      const state = {
        observations: [],
        selectedSpecies: null,
        speciesGroupId: '11',
        currentPlaceName: '',
        currentPlaceId: null,
        currentAoSites: [
          { id: 501, name: 'Skogteigen min', lat: 59.85, lon: 5.31, isMine: true, isPrivate: true },
          { id: 502, name: 'Hytta mi', lat: 59.86, lon: 5.32, isMine: true, isPrivate: true },
          { id: 503, name: 'Offentlig fuglelokalitet', lat: 59.87, lon: 5.33, isMine: false, isPrivate: false },
          { id: 504, name: 'Andres private', lat: 59.88, lon: 5.34, isMine: false, isPrivate: true },
        ],
      };

      initFeltLayout(state, dom, { getSpeciesGroup: () => '11', selectLocation: vi.fn() });
      await Promise.resolve();
      await Promise.resolve();

      // Tom tilstand viser melding om privat lokalitet
      expect(document.getElementById('felt-site-empty-text').textContent).toContain('privat lokalitet');
      // Skal aldri hente offentlige AO-lokaliteter for pattedyr
      expect(fetchAoSitesMock).not.toHaveBeenCalled();

      // Velg egen privat lokalitet -> gul farge (#eab308) + (Privat)-tekst
      state.currentPlaceName = 'Skogteigen min';
      state.currentPlaceId = 501;
      state.currentPlaceCoords = { lat: 59.85, lon: 5.31, isMine: true, isPrivate: true };
      dom.placeInput.value = 'Skogteigen min';
      document.dispatchEvent(new CustomEvent('lokalitet:valgt'));

      const mapCard = document.getElementById('felt-mini-map-card');
      expect(mapCard.dataset.siteColor).toBe('#eab308');
      expect(document.getElementById('loc-pinned-name').textContent).toContain('(Privat)');

      // Kun andre egne private lokaliteter (Hytta mi) tegnes — aldri offentlige eller andres private
      const allActiveLayers = activeLayersByGroup.flatMap((g) => g._layers);
      const otherDots = allActiveLayers.filter((c) => c.opts?.className === 'felt-mini-map-site-dot');
      expect(otherDots.length).toBe(1);
      expect(otherDots[0].coords).toEqual([59.86, 5.32]);
    } finally {
      delete window.L;
    }
  });

  it('har komplett kobling mellom arter.html, arter.js og 8-felt-layout.css for tommelmodus', () => {
    const arterHtml = fs.readFileSync(path.resolve(__dirname, '../../public/arter.html'), 'utf-8');
    const arterJs = fs.readFileSync(path.resolve(__dirname, '../../public/js/arter.js'), 'utf-8');
    const feltCss = fs.readFileSync(path.resolve(__dirname, '../../public/css/8-felt-layout.css'), 'utf-8');

    expect(arterHtml).toMatch(/<body[^>]*class="[^"]*page-report[^"]*"/);
    expect(arterHtml).not.toContain('id="layout-mode-nav-btn"');
    expect(arterHtml).toContain('id="gender-pair-hint"');

    expect(arterJs).toContain('initFeltLayout');
    expect(arterJs).toContain("new CustomEvent('lokalitet:valgt')");
    expect(arterJs).toContain('doCommit:');
    expect(arterJs).toContain('selectLocation:');

    expect(feltCss).toContain('.felt-group-extra-row');
    expect(feltCss).toContain('.felt-age-scroll.is-word-ages');
    expect(feltCss).toContain('body.layout-tommel.page-report .section-observasjon > #group-extra-fields-row');
    expect(feltCss).toMatch(/body\.layout-tommel\.page-report\s+\.header-actions\s*>\s*\.species-group-toggle\s*\{/);
  });

  it('viser Individ og Observasjon som standard på Enhet- og Metode-knappene i tommelmodus når standardverdier er satt', () => {
    document.body.classList.add('layout-tommel', 'page-report');
    const dom = buildMammalReportDom();
    dom.unitSelect.innerHTML = '<option value="">Ikkje oppgjeve</option><option value="Individer">Individ</option><option value="Bol/hi">Bol/hi</option>';
    dom.unitSelect.value = 'Individer';
    dom.unitSelect.dataset.defaultValue = 'Individer';
    dom.discoveryMethodSelect.innerHTML = '<option value="">Ikkje oppgjeve</option><option value="Observasjon">Observasjon</option><option value="Viltkamera">Viltkamera</option>';
    dom.discoveryMethodSelect.value = 'Observasjon';
    dom.discoveryMethodSelect.dataset.defaultValue = 'Observasjon';

    initFeltLayout({
      observations: [],
      selectedSpecies: { taxonName: 'Elg', speciesGroupId: '11' },
      speciesGroupId: '11',
    }, dom, { getSpeciesGroup: () => '11' });

    const unitBtn = document.getElementById('felt-btn-unit');
    const methodBtn = document.getElementById('felt-btn-method');
    expect(unitBtn.classList.contains('has-value')).toBe(true);
    expect(unitBtn.textContent).toContain('Individ');
    expect(methodBtn.classList.contains('has-value')).toBe(true);
    expect(methodBtn.textContent).toContain('Observasjon');

    // Simuler nullstilling tilbake til standard etter commit
    dom.unitSelect.value = dom.unitSelect.dataset.defaultValue;
    dom.discoveryMethodSelect.value = dom.discoveryMethodSelect.dataset.defaultValue;
    document.dispatchEvent(new CustomEvent('obs:extra-felt-nullstilt'));
    expect(unitBtn.textContent).toContain('Individ');
    expect(methodBtn.textContent).toContain('Observasjon');
  });

  it('lar bruker endre Enhet og Metode i tommelmodus også før art er valgt (aldri låst til Individ/Observasjon)', () => {
    document.body.classList.add('layout-tommel', 'page-report');
    const dom = buildMammalReportDom();
    dom.unitSelect.innerHTML = '<option value="">Ikkje oppgjeve</option><option value="Individer">Individ</option><option value="Bol/hi">Bol/hi</option>';
    dom.unitSelect.value = 'Individer';
    dom.unitSelect.dataset.defaultValue = 'Individer';
    dom.discoveryMethodSelect.innerHTML = '<option value="">Ikkje oppgjeve</option><option value="Observasjon">Observasjon</option><option value="Viltkamera">Viltkamera</option>';
    dom.discoveryMethodSelect.value = 'Observasjon';
    dom.discoveryMethodSelect.dataset.defaultValue = 'Observasjon';

    initFeltLayout({
      observations: [],
      selectedSpecies: null,
      speciesGroupId: '11',
      currentPlaceName: 'Skogteigen min',
      currentPlaceId: 501,
    }, dom, { getSpeciesGroup: () => '11' });

    const unitBtn = document.getElementById('felt-btn-unit');
    const methodBtn = document.getElementById('felt-btn-method');
    expect(unitBtn.disabled).toBe(false);
    expect(methodBtn.disabled).toBe(false);
    expect(unitBtn.textContent).toContain('Individ');
    expect(methodBtn.textContent).toContain('Observasjon');

    unitBtn.click();
    const bolBtn = Array.from(document.querySelectorAll('#felt-sheet-body .felt-option-btn'))
      .find((b) => b.textContent.includes('Bol/hi'));
    expect(bolBtn).toBeTruthy();
    bolBtn.click();
    expect(dom.unitSelect.value).toBe('Bol/hi');
    expect(unitBtn.textContent).toContain('Bol/hi');

    methodBtn.click();
    const kameraBtn = Array.from(document.querySelectorAll('#felt-sheet-body .felt-option-btn'))
      .find((b) => b.textContent.includes('Viltkamera'));
    expect(kameraBtn).toBeTruthy();
    kameraBtn.click();
    expect(dom.discoveryMethodSelect.value).toBe('Viltkamera');
    expect(methodBtn.textContent).toContain('Viltkamera');
  });

  it('har fjernet språkvelger fra header og toppmeny, og lagt den inn i settings.html', () => {
    document.body.classList.add('layout-tommel', 'page-report');
    const dom = buildReportDom();
    initFeltLayout({ observations: [], selectedSpecies: null }, dom, {});

    expect(document.getElementById('felt-lang-btn')).toBeNull();

    const indexHtml = fs.readFileSync(path.resolve(__dirname, '../../public/index.html'), 'utf-8');
    const arterHtml = fs.readFileSync(path.resolve(__dirname, '../../public/arter.html'), 'utf-8');
    expect(indexHtml).not.toContain('id="lang-menu-btn"');
    expect(arterHtml).not.toContain('id="lang-menu-btn"');

    const settingsHtml = fs.readFileSync(path.resolve(__dirname, '../../public/settings.html'), 'utf-8');
    expect(settingsHtml).toContain('id="lang-seg"');
    expect(settingsHtml).toContain('getAvailableLanguages');
    expect(settingsHtml).toContain('setLanguage');
  });

  it('viser tynn scrolleindikator under aldersfeltet for fugl og skjuler den for pattedyr', () => {
    document.body.classList.add('layout-tommel', 'page-report');
    const dom = buildReportDom();
    let gid = '8';
    const appState = {
      observations: [],
      selectedSpecies: { taxonName: 'Kjøttmeis', speciesGroupId: '8' },
      speciesGroupId: '8',
    };
    initFeltLayout(appState, dom, { getSpeciesGroup: () => gid });

    const ageCol = document.getElementById('felt-age-col');
    const ageScroll = document.getElementById('felt-age-scroll');
    const track = document.getElementById('felt-age-scroll-track');
    const thumb = document.getElementById('felt-age-scroll-thumb');

    expect(ageCol).not.toBeNull();
    expect(ageScroll.parentElement).toBe(ageCol);
    expect(track.parentElement).toBe(ageCol);

    // Simuler horisontal overflow for fugl
    Object.defineProperty(ageScroll, 'clientWidth', { value: 180, configurable: true });
    Object.defineProperty(ageScroll, 'scrollWidth', { value: 360, configurable: true });
    Object.defineProperty(ageScroll, 'scrollLeft', { value: 90, writable: true, configurable: true });

    ageScroll.dispatchEvent(new Event('scroll'));
    expect(track.hidden).toBe(false);
    expect(parseFloat(thumb.style.width)).toBe(50);
    expect(parseFloat(thumb.style.left)).toBe(25);

    // Pattedyr (ord-alder via buildMammalReportDom) -> indikatoren skjules sjølv om scrollWidth > clientWidth
    const mammalDom = buildMammalReportDom();
    initFeltLayout(
      { observations: [], selectedSpecies: { taxonName: 'Elg', speciesGroupId: '11' }, speciesGroupId: '11' },
      mammalDom,
      { getSpeciesGroup: () => '11' }
    );
    const mammalScroll = document.getElementById('felt-age-scroll');
    const mammalTrack = document.getElementById('felt-age-scroll-track');
    Object.defineProperty(mammalScroll, 'clientWidth', { value: 180, configurable: true });
    Object.defineProperty(mammalScroll, 'scrollWidth', { value: 360, configurable: true });
    mammalScroll.dispatchEvent(new Event('scroll'));
    expect(mammalTrack.hidden).toBe(true);
  });

  it('kobler Felt- og Hybrid-knappene sammen i én todelt kapsel og legger Vilkår, Versjon/Endringslogg og Hent nyaste versjon på om.html', () => {
    const feltCss = fs.readFileSync(path.resolve(__dirname, '../../public/css/8-felt-layout.css'), 'utf-8');
    expect(feltCss).toContain('body.layout-tommel.page-report .app-header .mode-pill');
    expect(feltCss).toContain('border-radius: 9px 0 0 9px !important;');
    expect(feltCss).toContain('border-radius: 0 9px 9px 0 !important;');

    const omHtml = fs.readFileSync(path.resolve(__dirname, '../../public/om.html'), 'utf-8');
    expect(omHtml).toContain('id="om-version-link"');
    expect(omHtml).toContain('href="/changelog.html"');
    expect(omHtml).toContain('id="version"');
    expect(omHtml).toContain('href="/vilkar.html"');
    expect(omHtml).toContain('id="force-update-btn"');
    expect(omHtml).toContain('/js/version.js');
    expect(omHtml).toContain('/js/force-update.js');
  });

  it('midtjusterer tommelgrepsknappen (H/V) i topplinja og plasserer han mellom title og header-actions', () => {
    const feltCss = fs.readFileSync(path.resolve(__dirname, '../../public/css/8-felt-layout.css'), 'utf-8');
    expect(feltCss).toContain('grid-template-columns: minmax(max-content, 1fr) auto minmax(max-content, 1fr) !important;');
    expect(feltCss).toContain('body.layout-tommel.page-report #felt-hand-btn');
    expect(feltCss).toContain('grid-column: 2;');
    expect(feltCss).toContain('justify-self: center;');

    const indexHtml = fs.readFileSync(path.resolve(__dirname, '../../public/index.html'), 'utf-8');
    const arterHtml = fs.readFileSync(path.resolve(__dirname, '../../public/arter.html'), 'utf-8');
    expect(indexHtml).toContain('<button type="button" class="felt-top-btn" id="felt-hand-btn"');
    expect(arterHtml).toContain('<button type="button" class="felt-top-btn" id="felt-hand-btn"');
  });

  it('bruker «Publiser på AO» og gir meir plass til minikartet i etterregistrering utan klipping', () => {
    const indexHtml = fs.readFileSync(path.resolve(__dirname, '../../public/index.html'), 'utf-8');
    const arterHtml = fs.readFileSync(path.resolve(__dirname, '../../public/arter.html'), 'utf-8');
    expect(indexHtml).toContain('Publiser på AO');
    expect(arterHtml).toContain('Publiser på AO');
    expect(indexHtml).not.toContain('Publiser til AO');
    expect(arterHtml).not.toContain('Publiser til AO');

    const feltCss = fs.readFileSync(path.resolve(__dirname, '../../public/css/8-felt-layout.css'), 'utf-8');
    expect(feltCss).toContain('grid-template-columns: minmax(0, 1.48fr) minmax(0, 1fr) minmax(0, 1fr) !important;');
    expect(feltCss).toContain('body.layout-tommel.page-report.felt-after-mode .tablet-input-column');
    expect(feltCss).toMatch(/\.felt-mini-map-card\s*\{[^}]*min-height:\s*0;/s);
  });

  it('lèt brukaren trykkja ein stad inni eit ord i artssøket for å setja inn og sletta bokstavar der', () => {
    document.body.classList.add('layout-tommel', 'page-report');
    const dom = buildReportDom();
    initFeltLayout({ observations: [], selectedSpecies: null }, dom, {});

    const kbWrap = document.getElementById('felt-thumb-kb');
    const caret = document.querySelector('.felt-search-caret');

    // Skriv "gråås" (mangler 'g' i "grågås")
    dom.input.click();
    for (const ch of ['g', 'r', 'å', 'å', 's']) {
      kbWrap.querySelector(`[data-kb-key="${ch}"]`).click();
    }
    expect(dom.input.value).toBe('gråås');

    // jsdom fallback bruker 9 px per teikn -> etter "grå" (indeks 3) er ~27 px
    dom.input.getBoundingClientRect = () => ({ left: 40, top: 100, width: 200, height: 38, right: 240, bottom: 138 });
    dom.input.dispatchEvent(new MouseEvent('click', { clientX: 40 + 27, clientY: 115, bubbles: true }));

    expect(caret.hidden).toBe(false);
    expect(parseFloat(caret.style.left)).toBeCloseTo(28, 0);

    // Set inn 'g' akkurat der markøren står -> "grågås"
    kbWrap.querySelector('[data-kb-key="g"]').click();
    expect(dom.input.value).toBe('grågås');
    expect(parseFloat(caret.style.left)).toBeCloseTo(37, 0);

    // BACKSPACE slettar 'g'-en me nettopp sette inn, ikkje 's' på slutten
    kbWrap.querySelector('[data-kb-key="BACKSPACE"]').click();
    expect(dom.input.value).toBe('gråås');
  });

  it('viser iOS-inspirert forstørringslupe ved finplassering av markør og oppdaterer markørposisjon ved dra', () => {
    vi.useFakeTimers();
    try {
      document.body.classList.add('layout-tommel', 'page-report');
      const dom = buildReportDom();
      dom.input.value = 'Svarttrost';
      dom.input.classList.add('species-selected');
      initFeltLayout(
        { observations: [], selectedSpecies: { taxonName: 'Svarttrost' } },
        dom,
        {},
      );

      dom.input.getBoundingClientRect = () => ({ left: 40, top: 160, width: 220, height: 38, right: 260, bottom: 198 });
      const loupe = document.getElementById('felt-text-loupe');
      expect(loupe).not.toBeNull();
      expect(loupe.hidden).toBe(true);

      // Hald inne på artssøket -> forstørringslupa dukkar opp etter kort hald
      dom.input.dispatchEvent(new MouseEvent('pointerdown', { clientX: 40 + 45, clientY: 175, bubbles: true }));
      vi.advanceTimersByTime(220);

      expect(loupe.hidden).toBe(false);
      expect(loupe.querySelector('.felt-text-loupe-before').textContent).toBe('Svart');
      expect(loupe.querySelector('.felt-text-loupe-after').textContent).toBe('trost');
      expect(dom.input.dataset.pendingClear).toBeUndefined();

      // Dra mot venstre til etter "Sv" (18 px) -> forstørra tekst følgjer markøren
      window.dispatchEvent(new MouseEvent('pointermove', { clientX: 40 + 18, clientY: 175, bubbles: true }));
      expect(loupe.querySelector('.felt-text-loupe-before').textContent).toBe('Sv');
      expect(loupe.querySelector('.felt-text-loupe-after').textContent).toBe('arttrost');

      // Slepp fingeren -> lupa forsvinn, markøren står att på indeks 2
      window.dispatchEvent(new MouseEvent('pointerup', { clientX: 40 + 18, clientY: 175, bubbles: true }));
      expect(loupe.hidden).toBe(true);

      const kbWrap = document.getElementById('felt-thumb-kb');
      kbWrap.querySelector('[data-kb-key="x"]').click();
      expect(dom.input.value).toBe('Svxarttrost');
    } finally {
      vi.useRealTimers();
    }
  });

  it('held minikartet synleg over innskrivingsfeltet for art og gjer knappane i minikartet større', () => {
    document.body.classList.add('layout-tommel', 'page-report');
    const dom = buildReportDom();
    initFeltLayout({ observations: [], selectedSpecies: null }, dom, {});

    const feltCss = fs.readFileSync(path.resolve(__dirname, '../../public/css/8-felt-layout.css'), 'utf-8');

    // Minikartet har garantert synleg minstehøgde over artsfeltet og skjules ikkje ved systemtastatur
    expect(feltCss).toMatch(/body\.layout-tommel\.page-report\s+\.tablet-list-column\s*\{[^}]*min-height:\s*clamp\(/s);
    expect(feltCss).not.toMatch(/body\.layout-tommel\.page-report\.felt-kb-open:not\(\.felt-thumb-kb-open\)\s+\.tablet-list-column,\s*\nbody\.layout-tommel\.page-report\.felt-kb-open:not\(\.felt-thumb-kb-open\)\s+\.felt-cockpit-grid\s*\{\s*display:\s*none\s*!important;/);
    expect(feltCss).toMatch(/body\.layout-tommel\.page-report\.felt-kb-open:not\(\.felt-thumb-kb-open\)\s+\.tablet-layout\s*\{[^}]*flex-direction:\s*column-reverse\s*!important;/s);

    // Større tommelvennlege knappar i minikartet (40x40 px, zoom 38 px høge, større SVG-ikon)
    expect(feltCss).toMatch(/body\.layout-tommel\.page-report\s+\.felt-mini-map-btn\s*\{[^}]*width:\s*40px;[^}]*height:\s*40px;/s);
    expect(feltCss).toMatch(/body\.layout-tommel\.page-report\s+\.felt-mini-map-zoom-group\s*\{[^}]*width:\s*40px;/s);
    expect(feltCss).toMatch(/body\.layout-tommel\.page-report\s+\.felt-mini-map-zoom-btn\s*\{[^}]*height:\s*38px;/s);

    expect(Number(document.querySelector('#felt-mini-map-layer svg')?.getAttribute('width'))).toBeGreaterThanOrEqual(20);
    expect(Number(document.querySelector('#felt-mini-map-expand svg')?.getAttribute('width'))).toBeGreaterThanOrEqual(20);
    expect(Number(document.querySelector('#felt-mini-map-recenter svg')?.getAttribute('width'))).toBeGreaterThanOrEqual(20);
    expect(Number(document.querySelector('#felt-mini-map-zoom-in svg')?.getAttribute('width'))).toBeGreaterThanOrEqual(18);
    expect(Number(document.querySelector('#felt-mini-map-zoom-out svg')?.getAttribute('width'))).toBeGreaterThanOrEqual(18);
  });

  it('byrjar nedst og rullar til topps når Liste / Send blir opna, og avbryt ved brukarsamhandling eller redusert rørsle', () => {
    vi.useFakeTimers();
    const origMatchMedia = window.matchMedia;
    let reduceMotion = false;
    window.matchMedia = vi.fn((query) => ({
      matches: query.includes('prefers-reduced-motion') ? reduceMotion : false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));

    try {
      document.body.classList.add('layout-tommel', 'page-report');
      const dom = buildReportDom();
      initFeltLayout({ observations: [], selectedSpecies: null }, dom, {});

      const listTab = document.querySelector('#felt-bottom-nav [data-felt-nav="list"]');
      const sheetBody = document.getElementById('felt-sheet-body');
      Object.defineProperty(sheetBody, 'scrollHeight', { configurable: true, value: 920 });
      Object.defineProperty(sheetBody, 'clientHeight', { configurable: true, value: 420 });

      // 1. Opnar Liste / Send -> startar nedst (920 - 420 = 500) og rullar opp til 0
      listTab.click();
      expect(sheetBody.scrollTop).toBe(500);

      vi.advanceTimersByTime(250);
      expect(sheetBody.scrollTop).toBeGreaterThan(0);
      expect(sheetBody.scrollTop).toBeLessThan(500);

      vi.advanceTimersByTime(1000);
      expect(sheetBody.scrollTop).toBe(0);

      // Lukk og opne igjen -> avbryt animasjonen umiddelbart ved wheel/touchstart
      listTab.click();
      listTab.click();
      expect(sheetBody.scrollTop).toBe(500);
      vi.advanceTimersByTime(250);
      const midScroll = sheetBody.scrollTop;
      expect(midScroll).toBeGreaterThan(0);
      expect(midScroll).toBeLessThan(500);

      sheetBody.dispatchEvent(new Event('touchstart', { bubbles: true }));
      vi.advanceTimersByTime(1000);
      expect(sheetBody.scrollTop).toBe(midScroll);

      // 2. Respekterer prefers-reduced-motion: reduce (startar rett på 0)
      reduceMotion = true;
      listTab.click();
      listTab.click();
      expect(sheetBody.scrollTop).toBe(0);
    } finally {
      window.matchMedia = origMatchMedia;
      vi.useRealTimers();
    }
  });

  it('speglvender observasjonsrada i venstrehandsmodus til bosspann, blyant, ± og til sist artsnamn', () => {
    const feltCss = fs.readFileSync(path.resolve(__dirname, '../../public/css/8-felt-layout.css'), 'utf-8');

    expect(feltCss).toMatch(
      /body\.layout-tommel\.page-report\[data-hand="left"\]\s+\.section-liste\s+table\.obs-table\s+tr:not\(\.obs-group-row\)\s*\{[^}]*display:\s*flex;[^}]*flex-direction:\s*row-reverse;/s
    );
    expect(feltCss).toMatch(
      /body\.layout-tommel\.page-report\[data-hand="left"\]\s+\.section-liste\s+table\.obs-table\s+td\.action-td\s*\{[^}]*display:\s*inline-flex;[^}]*flex-direction:\s*row-reverse;/s
    );
    expect(feltCss).toMatch(
      /body\.layout-tommel\.page-report\[data-hand="left"\]\s+\.section-liste\s+table\.obs-table\s+td\.action-td\s+\.delete-obs-btn\s*\{[^}]*margin-left:\s*0\s*!important;/s
    );
    expect(feltCss).toMatch(
      /body\.layout-tommel\.page-report\[data-hand="left"\]\s+\.section-liste\s+table\.obs-table\s+td\.obs-cell-count\s*\{[^}]*display:\s*flex;/s
    );
    expect(feltCss).toMatch(
      /body\.layout-tommel\.page-report\[data-hand="left"\]\s+\.section-liste\s+table\.obs-table\s+td\.obs-cell-primary\s*\{[^}]*flex:\s*1\s+1\s+0%;[^}]*min-width:\s*0;/s
    );
  });

  it('har «Avstand» som standardval i lokalitetsarket og plasserer stadnamnfeltet over lokalitetslista', () => {
    const indexHtml = fs.readFileSync(path.resolve(__dirname, '../../public/index.html'), 'utf-8');
    const arterHtml = fs.readFileSync(path.resolve(__dirname, '../../public/arter.html'), 'utf-8');

    expect(indexHtml).toMatch(/id="loc-sort-standard"[^>]*aria-checked="false"/);
    expect(indexHtml).toMatch(/id="loc-sort-avstand"[^>]*aria-checked="true"/);

    for (const html of [indexHtml, arterHtml]) {
      const labelPos = html.indexOf('for="place"');
      const inputPos = html.indexOf('id="place"');
      const dropdownPos = html.indexOf('id="ao-sites-dropdown"');
      expect(labelPos).toBeGreaterThan(-1);
      expect(inputPos).toBeGreaterThan(labelPos);
      expect(dropdownPos).toBeGreaterThan(inputPos);
    }
  });

  it('viser metrisk målestokk i midten nedst på minikartet', async () => {
    const scaleContainer = document.createElement('div');
    scaleContainer.className = 'leaflet-control-scale leaflet-control';
    const scaleLine = document.createElement('div');
    scaleLine.className = 'leaflet-control-scale-line';
    scaleLine.textContent = '200 m';
    scaleContainer.appendChild(scaleLine);

    const scaleAddTo = vi.fn(() => ({
      getContainer: () => scaleContainer,
    }));
    const scaleFactory = vi.fn(() => ({ addTo: scaleAddTo }));
    const prevL = window.L;
    window.L = {
      map: vi.fn(() => ({
        setView: vi.fn(),
        invalidateSize: vi.fn(),
        removeLayer: vi.fn(),
      })),
      control: { scale: scaleFactory },
      tileLayer: vi.fn(() => ({ addTo: vi.fn(() => ({})), redraw: vi.fn() })),
      layerGroup: vi.fn(() => ({ addTo: vi.fn(() => ({ clearLayers: vi.fn() })) })),
      circleMarker: vi.fn(() => ({ addTo: vi.fn() })),
      marker: vi.fn(() => ({ addTo: vi.fn() })),
      divIcon: vi.fn((opts) => opts),
      circle: vi.fn(() => ({ addTo: vi.fn() })),
      polygon: vi.fn(() => ({ addTo: vi.fn(() => ({ getBounds: vi.fn() })) })),
    };

    try {
      document.body.classList.add('layout-tommel', 'page-report');
      const dom = buildReportDom();
      const state = {
        observations: [],
        selectedSpecies: null,
        currentPlaceName: 'Svortland-Søri',
        currentPlaceId: 42,
        currentAoSites: [{ id: 42, name: 'Svortland-Søri', lat: 59.7912, lon: 5.2045 }],
      };

      initFeltLayout(state, dom, {});
      await Promise.resolve();
      await Promise.resolve();

      expect(scaleFactory).toHaveBeenCalledWith(
        expect.objectContaining({ metric: true, imperial: false })
      );
      expect(scaleAddTo).toHaveBeenCalledTimes(1);

      const scaleSlot = document.getElementById('felt-mini-map-scale');
      expect(scaleSlot).not.toBeNull();
      expect(scaleSlot.contains(scaleContainer)).toBe(true);
      expect(scaleSlot.textContent).toContain('200 m');

      const feltCss = fs.readFileSync(path.resolve(__dirname, '../../public/css/8-felt-layout.css'), 'utf-8');
      expect(feltCss).toMatch(
        /body\.layout-tommel\.page-report\s+\.felt-mini-map-scale\s*\{[^}]*bottom:\s*6px;[^}]*left:\s*50%;[^}]*transform:\s*translateX\(-50%\);/s
      );
      expect(feltCss).toContain('.felt-mini-map-scale .leaflet-control-scale-line');
    } finally {
      window.L = prevL;
    }
  });

  it('Snakk-knappen i botnmenyen sender tale:pointerdown, hindrar kontekstmeny/mousedown og lukkar ikkje Lokalitet', () => {
    document.body.classList.add('layout-tommel', 'page-report');
    const dom = buildReportDom();
    initFeltLayout({ observations: [], selectedSpecies: null }, dom, {});

    const nav = document.getElementById('felt-bottom-nav');
    const snakkBtn = nav.querySelector('[data-felt-nav="snakk"]');
    const pointerDownFelts = [];
    document.addEventListener('tale:pointerdown', (e) => pointerDownFelts.push(e.detail?.felt));

    const mousedownEv = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 });
    snakkBtn.dispatchEvent(mousedownEv);
    expect(mousedownEv.defaultPrevented).toBe(true);

    const ctxEv = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    snakkBtn.dispatchEvent(ctxEv);
    expect(ctxEv.defaultPrevented).toBe(true);

    // 1) Hovudskjerm -> art
    snakkBtn.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
    expect(pointerDownFelts).toEqual(['art']);

    // 2) Lokalitet-vising -> held arket ope og sender lokasjon
    document.getElementById('loc-change-btn').click();
    const sheetBackdrop = document.getElementById('felt-sheet-backdrop');
    expect(sheetBackdrop.hidden).toBe(false);
    snakkBtn.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
    expect(sheetBackdrop.hidden).toBe(false);
    expect(pointerDownFelts).toEqual(['art', 'lokasjon']);

    // 3) Liste-vising -> lukkar arket på pointerdown og sender art
    nav.querySelector('[data-felt-nav="list"]').click();
    expect(sheetBackdrop.hidden).toBe(false);
    snakkBtn.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
    expect(sheetBackdrop.hidden).toBe(true);
    expect(pointerDownFelts).toEqual(['art', 'lokasjon', 'art']);
  });

  it('hindrar tekstmerking og iOS-langtrykkmeny på knappar i GUI', () => {
    const baseCss = fs.readFileSync(path.resolve(__dirname, '../../public/css/2-base.css'), 'utf-8');
    const feltCss = fs.readFileSync(path.resolve(__dirname, '../../public/css/8-felt-layout.css'), 'utf-8');
    const siderCss = fs.readFileSync(path.resolve(__dirname, '../../public/css/9-felt-sider.css'), 'utf-8');
    const mapHtml = fs.readFileSync(path.resolve(__dirname, '../../public/map.html'), 'utf-8');

    expect(baseCss).toMatch(/button,[\s\S]*user-select:\s*none;[\s\S]*-webkit-touch-callout:\s*none;/);
    expect(feltCss).toMatch(/\.felt-nav-tab\s*\{[^}]*-webkit-user-select:\s*none;[^}]*user-select:\s*none;/s);
    expect(feltCss).toMatch(/\.felt-nav-tab\s*\{[^}]*-webkit-touch-callout:\s*none;/s);
    expect(siderCss).toMatch(/body\.felt-side\s+button[\s\S]*user-select:\s*none;/);
    expect(mapHtml).toMatch(/button,[\s\S]*user-select:\s*none;/);
  });

  it('viser grøn hake til høgre for artsnamnet under talesøk og stadfestar via alle fem vegane tilbake til rapportering', () => {
    vi.useFakeTimers();
    try {
      document.body.classList.add('layout-tommel', 'page-report');
      const dom = buildReportDom();
      dom.resultsEl = document.getElementById('results');
      dom.resultCount = document.createElement('div');
      dom.resultCount.id = 'result-count';
      const updateSectionStates = vi.fn();

      const setupPendingVoiceState = (state, opts = {}) => {
        const topSpecies = { taxonId: 10, taxonName: 'kråke', nynorsk: 'kråke', scientificName: 'Corvus corone', _taleConfidence: 91 };
        const altSpecies = { taxonId: 11, taxonName: 'nøttekråke', nynorsk: 'nøttekråke', scientificName: 'Nucifraga caryocatactes', _taleConfidence: 60 };
        state.selectedSpecies = topSpecies;
        state.currentResults = [topSpecies, altSpecies];
        state.activeIndex = 0;
        state.voiceConfirmPending = true;
        dom.input.value = 'kråke';
        dom.input.classList.add('species-selected');
        dom.input.dataset.voiceConfirmPending = 'true';
        dom.resultsEl.innerHTML = '';
        state.currentResults.forEach((item, idx) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'result-item' + (idx === 0 ? ' active' : '');
          btn.textContent = item.nynorsk;
          btn.addEventListener('click', () => {
            state.selectedSpecies = item;
            state.currentResults = [];
            state.activeIndex = -1;
            state.voiceConfirmPending = false;
            delete dom.input.dataset.voiceConfirmPending;
            dom.input.value = item.nynorsk;
            dom.resultsEl.innerHTML = '';
          });
          dom.resultsEl.appendChild(btn);
        });
        document.dispatchEvent(new CustomEvent('tale:sokt', { detail: { pendingConfirm: true } }));
        if (opts.openKb) {
          document.getElementById('search').click();
        }
      };

      const state = { observations: [], selectedSpecies: null, currentResults: [], activeIndex: -1 };
      const ctrl = initFeltLayout(state, dom, { updateSectionStates });

      const searchWrap = document.querySelector('#art-antall-row .input-wrap');
      const voiceConfirmBtn = document.getElementById('felt-voice-confirm-btn');
      const subtaxaBtn = document.getElementById('felt-btn-subtaxa');
      const taleBtn = searchWrap.querySelector('.tale-knapp');
      const hideBtn = document.getElementById('felt-kb-hide-btn');
      const kbCloseBtn = document.getElementById('felt-kb-close-btn');
      const kbEnterBtn = document.getElementById('felt-kb-enter-btn');

      // Rekkefølgja i skrivefeltet held på subtaxaBtn rett før taleBtn, og haka ligg føre clear/subtaxa
      expect(voiceConfirmBtn).not.toBeNull();
      expect(voiceConfirmBtn.hidden).toBe(true);
      expect(subtaxaBtn.nextElementSibling).toBe(taleBtn);

      const assertConfirmedBackToCockpit = (expectedName = 'kråke') => {
        expect(state.selectedSpecies?.nynorsk).toBe(expectedName);
        expect(dom.input.value).toBe(expectedName);
        expect(state.voiceConfirmPending).toBe(false);
        expect(dom.input.dataset.voiceConfirmPending).toBeUndefined();
        expect(voiceConfirmBtn.hidden).toBe(true);
        expect(document.body.classList.contains('felt-voice-confirm-open')).toBe(false);
        expect(document.body.classList.contains('felt-kb-open')).toBe(false);
        expect(document.getElementById('felt-thumb-kb').hidden).toBe(true);
        expect(state.currentResults).toEqual([]);
        expect(dom.resultsEl.children.length).toBe(0);
      };

      // 1. Trykkja på «Lat att»
      setupPendingVoiceState(state, { openKb: true });
      expect(voiceConfirmBtn.hidden).toBe(false);
      expect(document.body.classList.contains('felt-voice-confirm-open')).toBe(true);
      expect(ctrl).not.toBeNull();
      kbCloseBtn.click();
      assertConfirmedBackToCockpit('kråke');

      // 2. Trykkja på «Neste/Lat att»
      setupPendingVoiceState(state, { openKb: true });
      expect(voiceConfirmBtn.hidden).toBe(false);
      kbEnterBtn.click();
      assertConfirmedBackToCockpit('kråke');

      // 3. Trykkja på nedoverpila i enden av skrivefeltet (#felt-kb-hide-btn)
      setupPendingVoiceState(state, { openKb: false });
      expect(voiceConfirmBtn.hidden).toBe(false);
      expect(document.body.classList.contains('felt-voice-confirm-open')).toBe(true);
      hideBtn.click();
      assertConfirmedBackToCockpit('kråke');

      // 4. Trykkja på eit artsnamn i resultatlista (alternativ art)
      setupPendingVoiceState(state, { openKb: true });
      const altItem = dom.resultsEl.querySelectorAll('.result-item')[1];
      altItem.click();
      vi.advanceTimersByTime(10);
      assertConfirmedBackToCockpit('nøttekråke');

      // 5. Trykkja på grøn hake til høgre for artsnamnet i skrivefeltet
      setupPendingVoiceState(state, { openKb: true });
      expect(voiceConfirmBtn.hidden).toBe(false);
      voiceConfirmBtn.click();
      assertConfirmedBackToCockpit('kråke');
    } finally {
      vi.useRealTimers();
    }
  });

  it('framkallar ikkje tastatur ved talesøk eller ved trykk på × for å avvisa forslag', () => {
    vi.useFakeTimers();
    try {
      document.body.classList.add('layout-tommel', 'page-report');
      const dom = buildReportDom();
      dom.resultsEl = document.getElementById('results');
      dom.resultCount = document.createElement('div');
      dom.resultCount.id = 'result-count';
      const state = { observations: [], selectedSpecies: null, currentResults: [], activeIndex: -1 };
      initFeltLayout(state, dom, { updateSectionStates: vi.fn() });

      const thumbKb = document.getElementById('felt-thumb-kb');
      const clearBtn = document.getElementById('felt-clear-search');
      const focusSpy = vi.spyOn(dom.input, 'focus');

      const triggerVoiceSuggestion = () => {
        const species = { taxonId: 10, taxonName: 'kråke', nynorsk: 'kråke', scientificName: 'Corvus corone' };
        state.selectedSpecies = species;
        state.currentResults = [species];
        state.activeIndex = 0;
        state.voiceConfirmPending = true;
        dom.input.value = 'kråke';
        dom.input.classList.add('species-selected');
        dom.input.dataset.voiceConfirmPending = 'true';
        document.dispatchEvent(new CustomEvent('tale:sokt', { detail: { pendingConfirm: true } }));
      };

      // 1. Tommeltastatur-modus: opptak og taleforslag opnar ikkje tastaturet
      document.dispatchEvent(new CustomEvent('tale:tilstand', { detail: { tilstand: 'opptak', felt: 'art' } }));
      triggerVoiceSuggestion();
      expect(thumbKb.hidden).toBe(true);
      expect(document.body.classList.contains('felt-kb-open')).toBe(false);
      expect(focusSpy).not.toHaveBeenCalled();

      // 2. Trykk på × for å avvisa taleforslag held tastaturet lukka
      clearBtn.click();
      expect(dom.input.value).toBe('');
      expect(state.voiceConfirmPending).toBe(false);
      expect(thumbKb.hidden).toBe(true);
      expect(document.body.classList.contains('felt-kb-open')).toBe(false);
      expect(focusSpy).not.toHaveBeenCalled();

      // 3. Trykk på × når tastaturet ikkje er ope (t.d. 0 treff frå talesøk) opnar det heller ikkje
      dom.input.value = 'feilord';
      dom.input.dispatchEvent(new Event('input', { bubbles: true }));
      clearBtn.click();
      expect(dom.input.value).toBe('');
      expect(thumbKb.hidden).toBe(true);
      expect(document.body.classList.contains('felt-kb-open')).toBe(false);
      expect(focusSpy).not.toHaveBeenCalled();

      // 4. Eksplisitt trykk i søkefeltet opnar tommeltastaturet som venta
      dom.input.click();
      expect(thumbKb.hidden).toBe(false);
      expect(document.body.classList.contains('felt-kb-open')).toBe(true);

      // 5. OS-tastatur-modus: start av taleopptak og avvising med × fokuserer ikkje feltet
      localStorage.setItem('ao_thumb_kb_v2', 'os');
      focusSpy.mockClear();
      document.dispatchEvent(new CustomEvent('tale:tilstand', { detail: { tilstand: 'opptak', felt: 'art' } }));
      expect(thumbKb.hidden).toBe(true);
      expect(document.body.classList.contains('felt-kb-open')).toBe(false);

      triggerVoiceSuggestion();
      clearBtn.click();
      expect(dom.input.value).toBe('');
      expect(document.body.classList.contains('felt-kb-open')).toBe(false);
      expect(focusSpy).not.toHaveBeenCalled();
    } finally {
      localStorage.removeItem('ao_thumb_kb_v2');
      vi.useRealTimers();
    }
  });

  it('gjer det mogleg å siderulla aktivitetssnøggknappane med uavhengig rulling og rullehint per rad', () => {
    vi.useFakeTimers();
    try {
      const feltCss = fs.readFileSync(path.resolve(__dirname, '../../public/css/8-felt-layout.css'), 'utf-8');
      expect(feltCss).toMatch(/\.felt-activity-row\s*\{[^}]*overflow-x:\s*auto;[^}]*touch-action:\s*pan-x pan-y;/s);
      expect(feltCss).toMatch(/\.felt-act-btn\s*\{[^}]*touch-action:\s*pan-x pan-y;/s);
      expect(feltCss).toMatch(/\.felt-activity-grid\.is-reordering\s+\.felt-act-btn\s*\{[^}]*touch-action:\s*none;/s);
      expect(feltCss).toContain('.felt-activity-row[data-mer-hoyre]');
      expect(feltCss).toContain('.felt-activity-row[data-mer-venstre]');
      expect(feltCss).toContain('.felt-activity-row-wrap');
      expect(feltCss).toContain('.felt-activity-scroll-track');
      expect(feltCss).toContain('.felt-activity-scroll-thumb');
      expect(feltCss).toContain('.felt-activity-row.is-dragging-scroll');

      document.body.classList.add('layout-tommel', 'page-report');
      saveActivityPills(
        [
          { label: 'Stasjonær', value: '1' },
          { label: 'Rastende', value: '2' },
          { label: 'Overflygende', value: '3' },
          { label: 'Næringssøkende', value: '4' },
          { label: 'Syngende/spillende', value: '5' },
          { label: 'Varslende', value: '6' },
          { label: 'Matsøkende', value: '7' },
          { label: 'Hekkende', value: '8' },
        ],
        '8'
      );
      const dom = buildReportDom();
      const doCommit = vi.fn();
      const state = {
        observations: [],
        selectedSpecies: { taxonName: 'Kjøttmeis', nynorsk: 'kjøtmeis' },
        selectedSpeciesGroup: '8',
      };
      initFeltLayout(state, dom, { doCommit });

      const rows = Array.from(document.querySelectorAll('#felt-activity-grid .felt-activity-row'));
      const tracks = Array.from(document.querySelectorAll('#felt-activity-grid .felt-activity-scroll-track'));
      const thumbs = Array.from(document.querySelectorAll('#felt-activity-grid .felt-activity-scroll-thumb'));
      expect(rows).toHaveLength(2);
      expect(tracks).toHaveLength(2);
      expect(thumbs).toHaveLength(2);

      // Utan overløp skal scrolleindikatorane vera gøymde
      rows.forEach((row) => {
        Object.defineProperty(row, 'clientWidth', { configurable: true, value: 240 });
        Object.defineProperty(row, 'scrollWidth', { configurable: true, value: 240 });
        row.dispatchEvent(new Event('scroll'));
      });
      expect(tracks[0].hidden).toBe(true);
      expect(tracks[1].hidden).toBe(true);

      // Gi berre rad 0 overløp fyrst -> berre rad 0 får synleg scrolleindikator
      Object.defineProperty(rows[0], 'scrollWidth', { configurable: true, value: 480 });
      rows[0].dispatchEvent(new Event('scroll'));
      expect(tracks[0].hidden).toBe(false);
      expect(tracks[1].hidden).toBe(true);
      expect(parseFloat(thumbs[0].style.width)).toBeCloseTo(50, 1);
      expect(parseFloat(thumbs[0].style.left)).toBeCloseTo(0, 1);

      // Gi òg rad 1 overløp i jsdom
      Object.defineProperty(rows[1], 'scrollWidth', { configurable: true, value: 420 });

      // Trigger resize/scroll for å oppdatera rullehint og indikator på begge rader
      rows.forEach((row) => row.dispatchEvent(new Event('scroll')));
      expect(rows[0].hasAttribute('data-mer-hoyre')).toBe(true);
      expect(rows[0].hasAttribute('data-mer-venstre')).toBe(false);
      expect(rows[1].hasAttribute('data-mer-hoyre')).toBe(true);
      expect(rows[1].hasAttribute('data-mer-venstre')).toBe(false);
      expect(tracks[1].hidden).toBe(false);
      expect(parseFloat(thumbs[1].style.width)).toBeCloseTo(57.14, 1);
      expect(parseFloat(thumbs[1].style.left)).toBeCloseTo(0, 1);

      // Rull berre rad 0 med musehjul -> rad 1 skal stå heilt stille
      const wheelEv = new WheelEvent('wheel', { deltaY: 120, deltaX: 0, bubbles: true, cancelable: true });
      rows[0].dispatchEvent(wheelEv);
      expect(wheelEv.defaultPrevented).toBe(true);
      expect(rows[0].scrollLeft).toBe(120);
      expect(rows[1].scrollLeft).toBe(0);
      expect(rows[0].hasAttribute('data-mer-venstre')).toBe(true);
      expect(rows[0].hasAttribute('data-mer-hoyre')).toBe(true);
      expect(rows[1].hasAttribute('data-mer-venstre')).toBe(false);
      expect(parseFloat(thumbs[0].style.left)).toBeCloseTo(25, 1);
      expect(parseFloat(thumbs[1].style.left)).toBeCloseTo(0, 1);

      // Rull rad 1 heilt til høgre ende uavhengig av rad 0
      rows[1].scrollLeft = 180;
      rows[1].dispatchEvent(new Event('scroll'));
      expect(rows[1].scrollLeft).toBe(180);
      expect(rows[1].hasAttribute('data-mer-venstre')).toBe(true);
      expect(rows[1].hasAttribute('data-mer-hoyre')).toBe(false);
      expect(parseFloat(thumbs[1].style.left)).toBeCloseTo(42.86, 1);
      expect(rows[0].scrollLeft).toBe(120);

      // Oppdatering av antall (syncAll) skal ikkje nullstilla scrollLeft på radene
      dom.countInput.value = '3';
      dom.countInput.dispatchEvent(new Event('input', { bubbles: true }));
      const rowsAfterSync = Array.from(document.querySelectorAll('#felt-activity-grid .felt-activity-row'));
      expect(rowsAfterSync[0].scrollLeft).toBe(120);
      expect(rowsAfterSync[1].scrollLeft).toBe(180);

      // Touch-sveip/rulling avbryt langt trykk og hindrar utilsikta klikk-registrering
      const pill = rowsAfterSync[0].querySelector('.felt-act-btn');
      const pd = new Event('pointerdown', { bubbles: true });
      pd.pointerId = 9;
      pd.pointerType = 'touch';
      pd.clientX = 120;
      pd.clientY = 20;
      pill.dispatchEvent(pd);

      const pm = new Event('pointermove', { bubbles: true });
      pm.pointerId = 9;
      pm.clientX = 80;
      pm.clientY = 20;
      window.dispatchEvent(pm);

      vi.advanceTimersByTime(500);
      expect(document.getElementById('felt-activity-grid').classList.contains('is-reordering')).toBe(false);

      window.dispatchEvent(new Event('pointerup', { bubbles: true }));
      pill.click();
      expect(doCommit).not.toHaveBeenCalled();

      // Etter at klikk-undertrykkinga slepp, fungerer vanleg trykk igjen
      vi.advanceTimersByTime(220);
      pill.click();
      expect(doCommit).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('let PC-brukarar dra direkte på aktivitetsknappar med mus for å siderulla utan at dra-og-slepp tek over', () => {
    vi.useFakeTimers();
    try {
      document.body.classList.add('layout-tommel', 'page-report');
      saveActivityPills(
        [
          { label: 'Stasjonær', value: '1' },
          { label: 'Rastende', value: '2' },
          { label: 'Overflygende', value: '3' },
          { label: 'Næringssøkende', value: '4' },
          { label: 'Syngende/spillende', value: '5' },
          { label: 'Varslende', value: '6' },
          { label: 'Matsøkende', value: '7' },
          { label: 'Hekkende', value: '8' },
        ],
        '8'
      );
      const dom = buildReportDom();
      const doCommit = vi.fn();
      const state = {
        observations: [],
        selectedSpecies: { taxonName: 'Kjøttmeis', nynorsk: 'kjøtmeis' },
        selectedSpeciesGroup: '8',
      };
      initFeltLayout(state, dom, { doCommit });

      const rows = Array.from(document.querySelectorAll('#felt-activity-grid .felt-activity-row'));
      const thumbs = Array.from(document.querySelectorAll('#felt-activity-grid .felt-activity-scroll-thumb'));
      rows.forEach((row) => {
        Object.defineProperty(row, 'clientWidth', { configurable: true, value: 240 });
        Object.defineProperty(row, 'scrollWidth', { configurable: true, value: 480 });
      });

      const firstPill = rows[0].querySelector('.felt-act-btn');
      expect(firstPill.getAttribute('draggable')).toBe('false');
      expect(firstPill.draggable).toBe(false);

      // Musetrykk direkte på knappen skal ikkje gjera han draggable og skal starta siderulling ved rørsle
      const pd = new Event('pointerdown', { bubbles: true });
      pd.pointerId = 1;
      pd.pointerType = 'mouse';
      pd.clientX = 160;
      pd.clientY = 20;
      firstPill.dispatchEvent(pd);
      expect(firstPill.draggable).toBe(false);

      const md = new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 160, clientY: 20 });
      firstPill.dispatchEvent(md);
      expect(rows[0].classList.contains('is-dragging-scroll')).toBe(true);

      // Dra musa 60 px mot venstre -> scrollLeft aukar til 60 på rad 0, rad 1 står stille
      window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 100, clientY: 20 }));
      expect(rows[0].scrollLeft).toBe(60);
      expect(rows[1].scrollLeft).toBe(0);
      expect(rows[0].dataset.isDragging).toBe('true');
      expect(rows[0].hasAttribute('data-mer-venstre')).toBe(true);
      expect(parseFloat(thumbs[0].style.left)).toBeCloseTo(12.5, 1);

      // Langtrykk-timeren skal vera avbroten av muserullinga så omsortering ikkje slår inn
      vi.advanceTimersByTime(500);
      expect(document.getElementById('felt-activity-grid').classList.contains('is-reordering')).toBe(false);

      // Slepp musa og sjekk at utilsikta klikk etter dra-rulling blir undertrykt
      window.dispatchEvent(new Event('pointerup', { bubbles: true }));
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      expect(rows[0].classList.contains('is-dragging-scroll')).toBe(false);
      firstPill.click();
      expect(doCommit).not.toHaveBeenCalled();

      // Etter at undertrykkinga er over, skal vanleg klikk registrera som normalt
      vi.advanceTimersByTime(220);
      firstPill.click();
      expect(doCommit).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('viser snurresirkel medan lokalitetar lastar, hentar automatisk ved GPS-panorering og brukar zoom >= 15 (200 m målestokk)', async () => {
    let currentZoom = 13;
    const flyToMock = vi.fn((_coords, zoom) => {
      if (Number.isFinite(zoom)) currentZoom = zoom;
    });
    const setViewMock = vi.fn((_coords, zoom) => {
      if (Number.isFinite(zoom)) currentZoom = zoom;
    });

    let resolveSitesFetch;
    let rejectSitesFetch;
    fetchAoSitesMock.mockImplementationOnce(
      () => new Promise((resolve) => { resolveSitesFetch = resolve; }),
    );

    window.L = {
      map: vi.fn((_el, opts) => {
        if (Number.isFinite(opts?.zoom)) currentZoom = opts.zoom;
        return {
          setView: setViewMock,
          flyTo: flyToMock,
          getCenter: () => ({ lat: 59.825, lng: 5.25 }),
          getZoom: () => currentZoom,
          getSize: () => ({ x: 320, y: 180 }),
          invalidateSize: vi.fn(),
          removeLayer: vi.fn(),
        };
      }),
      tileLayer: vi.fn(() => ({ addTo: vi.fn() })),
      layerGroup: vi.fn(() => ({ addTo: vi.fn(() => ({ clearLayers: vi.fn() })) })),
      circleMarker: vi.fn(() => ({ addTo: vi.fn() })),
      marker: vi.fn(() => ({ addTo: vi.fn() })),
      divIcon: vi.fn((opts) => opts),
      circle: vi.fn(() => ({ addTo: vi.fn() })),
    };

    const origGeo = navigator.geolocation;
    const getCurrentPositionMock = vi.fn((success) => {
      success({ coords: { latitude: 59.825, longitude: 5.25, accuracy: 20 } });
    });
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition: getCurrentPositionMock },
    });

    try {
      document.body.classList.add('layout-tommel', 'page-report');
      const dom = buildReportDom();
      const state = {
        observations: [],
        selectedSpecies: null,
        currentPlaceName: '',
        currentPlaceId: null,
        currentAoSites: [{ id: 10, name: 'Gamal lokalitet', lat: 59.6, lon: 5.1 }],
      };

      initFeltLayout(state, dom, {});
      await Promise.resolve();
      await Promise.resolve();

      const spinner = document.getElementById('felt-mini-map-spinner');
      expect(spinner).not.toBeNull();
      expect(spinner.hidden).toBe(true);

      // Trykk GPS -> panorerer med zoom >= 15 (200 m målestokk) og startar automatisk lokalitetslasting med snurresirkel
      document.getElementById('felt-mini-map-recenter').click();
      expect(flyToMock).toHaveBeenLastCalledWith([59.825, 5.25], 15, expect.any(Object));
      expect(spinner.hidden).toBe(false);
      await vi.waitFor(() => {
        expect(fetchAoSitesMock).toHaveBeenCalledWith(59.825, 5.25, expect.any(Number));
      });

      // Når lastinga blir ferdig, blir snurresirkelen fjerna straks
      resolveSitesFetch([{ id: 99, name: 'Ny lokalitet', lat: 59.8252, lon: 5.2503 }]);
      await vi.waitFor(() => {
        expect(spinner.hidden).toBe(true);
      });

      // Ved feil under lasting skal snurresirkelen òg fjernast
      fetchAoSitesMock.mockImplementationOnce(
        () => new Promise((_res, rej) => { rejectSitesFetch = rej; }),
      );
      getCurrentPositionMock.mockImplementationOnce((success) => {
        success({ coords: { latitude: 59.95, longitude: 5.4, accuracy: 20 } });
      });
      document.getElementById('felt-mini-map-recenter').click();
      expect(spinner.hidden).toBe(false);
      await vi.waitFor(() => {
        expect(fetchAoSitesMock).toHaveBeenCalledWith(59.95, 5.4, expect.any(Number));
      });

      rejectSitesFetch(new Error('network fail'));
      await vi.waitFor(() => {
        expect(spinner.hidden).toBe(true);
      });
    } finally {
      delete window.L;
      Object.defineProperty(navigator, 'geolocation', {
        configurable: true,
        value: origGeo,
      });
    }
  });

  it('brukar standard GPS-zoom 15 (200 m målestokk) og klynger berre når minst 3 lokalitetar ligg tett saman', async () => {
    let currentZoom = 15;
    const clusterMarkers = [];
    const singleDots = [];

    window.L = {
      map: vi.fn((_el, opts) => {
        if (Number.isFinite(opts?.zoom)) currentZoom = opts.zoom;
        return {
          setView: vi.fn((_c, z) => { if (Number.isFinite(z)) currentZoom = z; }),
          flyTo: vi.fn((_c, z) => { if (Number.isFinite(z)) currentZoom = z; }),
          getCenter: () => ({ lat: 59.80, lng: 5.20 }),
          getZoom: () => currentZoom,
          getSize: () => ({ x: 320, y: 180 }),
          invalidateSize: vi.fn(),
          removeLayer: vi.fn(),
        };
      }),
      tileLayer: vi.fn(() => ({ addTo: vi.fn() })),
      layerGroup: vi.fn(() => ({ addTo: vi.fn(() => ({ clearLayers: vi.fn() })) })),
      circleMarker: vi.fn((coords, opts) => {
        if (opts?.className === 'felt-mini-map-site-dot') {
          singleDots.push(coords);
        }
        return { addTo: vi.fn(), bindTooltip: vi.fn(), on: vi.fn() };
      }),
      marker: vi.fn((coords, opts) => {
        if (opts?.icon?.className?.includes('felt-mini-cluster-icon')) {
          clusterMarkers.push({ coords, html: opts.icon.html });
        }
        return { addTo: vi.fn(), on: vi.fn() };
      }),
      divIcon: vi.fn((opts) => opts),
      circle: vi.fn(() => ({ addTo: vi.fn(), bindTooltip: vi.fn(), on: vi.fn() })),
    };

    try {
      document.body.classList.add('layout-tommel', 'page-report');
      const dom = buildReportDom();
      const state = {
        observations: [],
        selectedSpecies: null,
        currentPlaceName: '',
        currentPlaceId: null,
        currentPosition: { lat: 59.80, lon: 5.20, accuracy: 15, isFallback: false },
        currentAoSites: [
          // To lokalitetar ~30 m frå kvarandre: skal IKKJE slåast saman til klynge
          { id: 1, name: 'Par A', lat: 59.8010, lon: 5.2010 },
          { id: 2, name: 'Par B', lat: 59.8012, lon: 5.2013 },
          // Tre lokalitetar tett innanfor 25 m: skal slåast saman til ei klynge (3)
          { id: 3, name: 'Klynge 1', lat: 59.8050, lon: 5.2050 },
          { id: 4, name: 'Klynge 2', lat: 59.8051, lon: 5.2051 },
          { id: 5, name: 'Klynge 3', lat: 59.80515, lon: 5.2052 },
        ],
      };

      initFeltLayout(state, dom, {});
      await Promise.resolve();
      await Promise.resolve();

      // Standard GPS-zoom ved oppstart er 15 (200 m målestokk)
      expect(currentZoom).toBe(15);
      expect(document.getElementById('felt-mini-map-card')?.dataset.zoom).toBe('15');
      // Berre den tette gruppa på 3 blir klynga; paret på 2 held seg som einskildpunkt
      expect(clusterMarkers).toHaveLength(1);
      expect(clusterMarkers[0].html).toContain('>3<');
      expect(singleDots).toHaveLength(2);
    } finally {
      delete window.L;
    }
  });

  it('gir bunn-arket rette ID-ar, set is-menu og støttar forceOpen utan toggle-lukking på Liste/Send og Meny', () => {
    document.body.classList.add('layout-tommel', 'page-report');
    const dom = buildReportDom();
    const feltApi = initFeltLayout({ observations: [{ id: 1 }], selectedSpecies: null }, dom, {});

    const backdrop = document.getElementById('felt-sheet-backdrop');
    const sheet = document.getElementById('felt-sheet');
    const header = document.getElementById('felt-sheet-header');
    expect(sheet).not.toBeNull();
    expect(header).not.toBeNull();
    expect(sheet.classList.contains('felt-sheet')).toBe(true);
    expect(header.classList.contains('felt-sheet-header')).toBe(true);

    const events = [];
    const onSheetOpen = (e) => events.push(e.detail?.kind);
    document.addEventListener('felt:sheet-opened', onSheetOpen);

    try {
      // Liste/Send med forceOpen held arket ope ved gjentekne kall
      feltApi.openListSheet({ forceOpen: true });
      expect(backdrop.hidden).toBe(false);
      expect(sheet.classList.contains('is-list')).toBe(true);
      feltApi.openListSheet({ forceOpen: true });
      expect(backdrop.hidden).toBe(false);
      expect(sheet.classList.contains('is-list')).toBe(true);
      // Vanleg kall utan forceOpen togglar arket att
      feltApi.openListSheet();
      expect(backdrop.hidden).toBe(true);

      // Meny med forceOpen set is-menu, sender felt:sheet-opened og held arket ope
      feltApi.openMenuSheet({ forceOpen: true });
      expect(backdrop.hidden).toBe(false);
      expect(sheet.classList.contains('is-menu')).toBe(true);
      expect(events).toContain('menu');
      feltApi.openMenuSheet({ forceOpen: true });
      expect(backdrop.hidden).toBe(false);
      expect(sheet.classList.contains('is-menu')).toBe(true);
      // Vanleg kall utan forceOpen togglar menyarket att og ryddar is-menu
      feltApi.openMenuSheet();
      expect(backdrop.hidden).toBe(true);
      expect(sheet.classList.contains('is-menu')).toBe(false);
    } finally {
      document.removeEventListener('felt:sheet-opened', onSheetOpen);
    }
  });

  it('hindrar merking av tekst og kontekstmeny ved langtrykk på rapporteringsskjermen og Liste / Send, men let skrivefelt vera redigerbare', () => {
    document.body.classList.add('layout-tommel', 'page-report');
    const dom = buildReportDom();
    const feltApi = initFeltLayout({ observations: [{ id: 1 }], selectedSpecies: null }, dom, {});

    // 1. CSS i 8-felt-layout.css skal dekkja body.page-report, .felt-sheet, .section-liste,
    //    .section-handlinger og .tablet-list-column, og oppheva for skrivefelt.
    const feltCss = fs.readFileSync(path.resolve(__dirname, '../../public/css/8-felt-layout.css'), 'utf-8');
    expect(feltCss).toMatch(/body\.page-report,\s*body\.page-report \*:not\(input\):not\(textarea\):not\(\[contenteditable="true"\]\)[\s\S]*-webkit-user-select:\s*none;[\s\S]*user-select:\s*none;[\s\S]*-webkit-touch-callout:\s*none;/);
    expect(feltCss).toContain('body.page-report .section-liste');
    expect(feltCss).toContain('body.page-report .section-handlinger');
    expect(feltCss).toContain('body.page-report .felt-sheet');
    expect(feltCss).toMatch(/body\.page-report input,\s*body\.page-report textarea,\s*body\.page-report \[contenteditable="true"\]\s*\{[^}]*user-select:\s*text;/s);

    // 2. selectstart og contextmenu blir stoppa på vanleg GUI-tekst i både hovudskjerm og Liste / Send
    const placeLabel = document.getElementById('loc-pinned-label');
    const listSelectEv = new Event('selectstart', { bubbles: true, cancelable: true });
    placeLabel.dispatchEvent(listSelectEv);
    expect(listSelectEv.defaultPrevented).toBe(true);

    feltApi.openListSheet({ forceOpen: true });
    const listSection = document.querySelector('.section-liste');
    const sendSection = document.querySelector('.section-handlinger');
    const sheetTitle = document.getElementById('felt-sheet-title');

    for (const target of [sheetTitle, listSection, sendSection]) {
      const selEv = new Event('selectstart', { bubbles: true, cancelable: true });
      target.dispatchEvent(selEv);
      expect(selEv.defaultPrevented).toBe(true);

      const ctxEv = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
      target.dispatchEvent(ctxEv);
      expect(ctxEv.defaultPrevented).toBe(true);
    }

    // 3. Ekte tekstfelt (#place) held fram med å tillata tekstmerking og kontekstmeny
    const placeInput = document.getElementById('place');
    const placeSelEv = new Event('selectstart', { bubbles: true, cancelable: true });
    placeInput.dispatchEvent(placeSelEv);
    expect(placeSelEv.defaultPrevented).toBe(false);

    const placeCtxEv = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    placeInput.dispatchEvent(placeCtxEv);
    expect(placeCtxEv.defaultPrevented).toBe(false);
  });

  it('gjer radiuslokalitetar gjennomsiktige inni (fillOpacity: 0) i minikartet og plasserer laste-indikatoren rett under lokalitetsboksen', async () => {
    const circleRecords = [];
    const makeLayer = (records, coords, opts) => {
      const layer = {
        coords,
        opts,
        addTo: vi.fn(() => layer),
        bindTooltip: vi.fn(() => layer),
        on: vi.fn(() => layer),
      };
      records.push(layer);
      return layer;
    };

    window.L = {
      map: vi.fn(() => ({
        createPane: vi.fn(() => ({ style: {} })),
        setView: vi.fn(),
        flyTo: vi.fn(),
        fitBounds: vi.fn(),
        invalidateSize: vi.fn(),
        removeLayer: vi.fn(),
      })),
      tileLayer: vi.fn(() => ({ addTo: vi.fn() })),
      layerGroup: vi.fn(() => ({ addTo: vi.fn(() => ({ clearLayers: vi.fn() })) })),
      circleMarker: vi.fn((coords, opts) => makeLayer([], coords, opts)),
      polygon: vi.fn((coords, opts) => makeLayer([], coords, opts)),
      marker: vi.fn((coords, opts) => makeLayer([], coords, opts)),
      divIcon: vi.fn((opts) => opts),
      circle: vi.fn((coords, opts) => makeLayer(circleRecords, coords, opts)),
    };

    try {
      document.body.classList.add('layout-tommel', 'page-report');
      const dom = buildReportDom();
      const state = {
        observations: [],
        selectedSpecies: null,
        currentPlaceName: 'Valt radius',
        currentPlaceId: 1,
        currentPlaceCoords: { lat: 59.80, lon: 5.20, acc: 800 },
        currentAoSites: [
          { id: 1, name: 'Valt radius', lat: 59.80, lon: 5.20, raw: { accuracy: 800 } },
          { id: 2, name: 'Nabolokalitet', lat: 59.802, lon: 5.202, raw: { accuracy: 300 } },
        ],
      };

      initFeltLayout(state, dom, { selectLocation: vi.fn() });
      await Promise.resolve();
      await Promise.resolve();

      const otherRadius = circleRecords.find((c) => c.opts?.className === 'felt-mini-map-site-radius');
      const selectedRadius = circleRecords.find((c) => c.opts?.className === 'felt-site-shape-pulse');
      expect(otherRadius?.opts?.fillOpacity).toBe(0);
      expect(otherRadius?.opts?.fill).not.toBe(false);
      expect(otherRadius?.opts?.interactive).toBe(true);
      expect(selectedRadius?.opts?.fillOpacity).toBe(0);

      const feltCss = fs.readFileSync(path.resolve(__dirname, '../../public/css/8-felt-layout.css'), 'utf-8');
      expect(feltCss).toMatch(/@keyframes felt-site-shape-breathe\s*\{[\s\S]*?fill-opacity:\s*0;/);
      expect(feltCss).toMatch(/@keyframes felt-site-shape-breathe-yellow\s*\{[\s\S]*?fill-opacity:\s*0;/);
      expect(feltCss).toMatch(
        /body\.layout-tommel\.page-report\s+\.felt-mini-map-spinner\s*\{[^}]*position:\s*absolute;[^}]*top:\s*45px;[^}]*left:\s*50%;[^}]*transform:\s*translateX\(-50%\);[^}]*z-index:\s*1005;[^}]*pointer-events:\s*none;/s
      );
      expect(feltCss).toContain('.felt-mini-map-toast:not([hidden]) + .felt-mini-map-spinner');
    } finally {
      delete window.L;
    }
  });

  it('registrerer tastetrykk på minitastaturet straks på pointerdown utan dobbeltskriving, støttar overlappande tommelrykk og glipetreff', () => {
    document.body.classList.add('layout-tommel', 'page-report');
    const dom = buildReportDom();
    const state = {
      observations: [],
      selectedSpecies: null,
      currentResults: [{ taxonName: 'Gråmåke', nynorsk: 'gråmåse' }],
      activeIndex: 0,
    };

    initFeltLayout(state, dom, {});
    dom.input.click();

    const kbWrap = document.getElementById('felt-thumb-kb');
    const kbKeys = document.getElementById('felt-kb-keys');
    const keyG = kbWrap.querySelector('[data-kb-key="g"]');
    const keyR = kbWrap.querySelector('[data-kb-key="r"]');
    const keySpace = kbWrap.querySelector('[data-kb-key=" "]');
    const keyBack = kbWrap.querySelector('[data-kb-key="BACKSPACE"]');
    const keyEnter = kbWrap.querySelector('[data-kb-key="ENTER"]');

    const firePtr = (target, type, extra = {}) => {
      const ev = new Event(type, { bubbles: true, cancelable: true });
      Object.assign(ev, extra);
      target.dispatchEvent(ev);
      return ev;
    };

    // 1. touchstart på tastefeltet hindrar standardhandtering (scroll/zoom/forseinka klikk)
    const tsEv = firePtr(keyG, 'touchstart');
    expect(tsEv.defaultPrevented).toBe(true);

    // 2. Overlappande tommeltrykk: pointer 1 ned på 'g', pointer 2 ned på 'r' før pointer 1 slepp
    firePtr(keyG, 'pointerdown', { pointerId: 1, clientX: 50, clientY: 50 });
    expect(dom.input.value).toBe('g');
    expect(keyG.classList.contains('is-pressed')).toBe(true);

    firePtr(keyR, 'pointerdown', { pointerId: 2, clientX: 80, clientY: 50 });
    expect(dom.input.value).toBe('gr');
    expect(keyR.classList.contains('is-pressed')).toBe(true);

    // Etterfølgjande click etter pointerdown skal ikkje dobbeltskriva
    keyG.click();
    keyR.click();
    expect(dom.input.value).toBe('gr');

    // pointerup på window fjernar is-pressed
    firePtr(window, 'pointerup', { pointerId: 1 });
    expect(keyG.classList.contains('is-pressed')).toBe(false);
    expect(keyR.classList.contains('is-pressed')).toBe(true);
    firePtr(window, 'pointerup', { pointerId: 2 });
    expect(keyR.classList.contains('is-pressed')).toBe(false);

    // 3. Trykk i 3px-glipa mellom tastar treffer næraste tast
    keyG.getBoundingClientRect = () => ({ left: 40, top: 40, right: 64, bottom: 72, width: 24, height: 32 });
    keyR.getBoundingClientRect = () => ({ left: 67, top: 40, right: 91, bottom: 72, width: 24, height: 32 });
    const row0 = kbKeys.querySelector('.felt-kb-row-0');
    firePtr(row0, 'pointerdown', { pointerId: 3, clientX: 65, clientY: 56 });
    expect(dom.input.value).toBe('grg');
    firePtr(window, 'pointerup', { pointerId: 3 });

    // 4. Backspace verkar straks på pointerdown
    firePtr(keyBack, 'pointerdown', { pointerId: 4, clientX: 200, clientY: 120 });
    expect(dom.input.value).toBe('gr');
    firePtr(window, 'pointerup', { pointerId: 4 });

    // 5. Mellomrom med tekst set inn mellomrom på pointerup (beheld langtrykk-styreflate)
    firePtr(keySpace, 'pointerdown', { pointerId: 5, clientX: 100, clientY: 150 });
    expect(dom.input.value).toBe('gr');
    firePtr(window, 'pointerup', { pointerId: 5, clientX: 102, clientY: 152 });
    expect(dom.input.value).toBe('gr ');

    // 6. Neste/Lat att lukkar tastaturet fyrst på pointerup så trykket ikkje lek ned til botnmenyen
    firePtr(keyEnter, 'pointerdown', { pointerId: 6, clientX: 220, clientY: 150 });
    expect(kbWrap.hidden).toBe(false);
    firePtr(window, 'pointerup', { pointerId: 6, clientX: 220, clientY: 150 });
    expect(chooseItemMock).toHaveBeenCalledTimes(1);
    expect(kbWrap.hidden).toBe(true);
  });

  it('tvinger full breidd på Medobs/Fleire aktivitetar, har +-knapp til høgre og avgrensar til 20 snøggknappar / 10 per rad', () => {
    // enforceMaxPerRow balanserer utan å bryta rekkjefølgja
    const twenty = Array.from({ length: 20 }, (_, i) => i);
    const [a0, a1] = enforceMaxPerRow([twenty.slice(0, 14), twenty.slice(14)], 10);
    expect(a0).toHaveLength(10);
    expect(a1).toHaveLength(10);
    expect([...a0, ...a1]).toEqual(twenty);

    const [b0, b1] = enforceMaxPerRow([twenty.slice(0, 3), twenty.slice(3)], 10);
    expect(b0).toHaveLength(10);
    expect(b1).toHaveLength(10);
    expect([...b0, ...b1]).toEqual(twenty);

    // Lagring og lasting støttar 20, men avgrensar over 20
    const twentyTwo = Array.from({ length: 22 }, (_, i) => ({
      value: String(i + 1),
      label: `Aktivitet ${i + 1}`,
      short: `A${i + 1}`,
    }));
    saveActivityPills(twentyTwo, '8');

    const dom = buildReportDom();
    document.body.classList.add('layout-tommel', 'page-report');
    const state = {
      observations: [],
      selectedSpecies: { taxonName: 'Kjøttmeis', nynorsk: 'kjøtmeis' },
      selectedSpeciesGroup: '8',
    };
    initFeltLayout(state, dom, { doCommit: vi.fn() });

    const rows = Array.from(document.querySelectorAll('#felt-activity-grid .felt-activity-row'));
    expect(rows).toHaveLength(2);
    expect(rows[0].querySelectorAll('.felt-act-btn')).toHaveLength(10);
    expect(rows[1].querySelectorAll('.felt-act-btn')).toHaveLength(10);

    // +-knapp ligg alltid heilt til høgre inni kvar aktivitetsrad
    const rowAddBtns = rows.map((row) => row.querySelector('.felt-act-add-btn'));
    rowAddBtns.forEach((addBtn, rowIdx) => {
      expect(addBtn).not.toBeNull();
      expect(addBtn.tagName).toBe('A');
      expect(addBtn.getAttribute('href')).toContain('/aktivitetsknappar.html');
      expect(addBtn.getAttribute('href')).toContain('gruppe=8');
      expect(addBtn.textContent.trim()).toBe('+');
      expect(addBtn.dataset.feltRowAdd).toBe(String(rowIdx));
      expect(rows[rowIdx].lastElementChild).toBe(addBtn);
    });
    expect(document.getElementById('felt-act-add')).toBeNull();

    // #felt-act-more viser alltid heile teksten sjølv med 20 knappar (fast breidd)
    const moreBtn = document.getElementById('felt-act-more');
    expect(moreBtn).not.toBeNull();
    expect(moreBtn.textContent.trim()).toBe(moreBtn.title.trim());
    expect(moreBtn.textContent.trim()).toMatch(/Fle(i)?re aktivitet(a)?r/);

    // CSS tvinger breidd på Medobs/Fleire aktivitetar utan ellipsis/klipping
    const feltCss = fs.readFileSync(path.resolve(__dirname, '../../public/css/8-felt-layout.css'), 'utf-8');
    expect(feltCss).toMatch(/\.felt-activity-left\s*\{[^}]*flex:\s*0 0 auto;[^}]*min-width:\s*max-content;/s);
    expect(feltCss).toMatch(/\.felt-activity-left\s+\.felt-rail-btn\s*\{[^}]*min-width:\s*max-content;[^}]*white-space:\s*nowrap;[^}]*overflow:\s*visible;/s);
    expect(feltCss).toMatch(/\.felt-act-add-btn\s*\{[^}]*min-width:\s*44px;/s);
  });

  it('viser to-rads livsstadium-knappar med +-lenkje og «Fleire livsstadium»-knapp til venstre for Eining for karplantar', async () => {
    const dom = buildReportDom();
    // Legg inn karplante-stadium og einingar i select-felta
    dom.ageSelect.innerHTML = [
      '<option value="">Ikke angitt</option>',
      '<option value="Hvilestadium">Hvilestadium</option>',
      '<option value="Knoppskyting">Knoppskyting</option>',
      '<option value="Fullt utviklede blad">Fullt utviklede blad</option>',
      '<option value="Blomsterknopper">Blomsterknopper</option>',
      '<option value="Blomstring">Blomstring</option>',
      '<option value="Avblomstret">Avblomstret</option>',
      '<option value="I frukt">I frukt</option>',
    ].join('');
    const unitSelect = document.createElement('select');
    unitSelect.id = 'unit';
    unitSelect.innerHTML = '<option value="">Ikke angitt</option><option value="Planter">Planter</option>';
    document.body.appendChild(unitSelect);
    dom.unitSelect = unitSelect;
    dom.placeInput.value = 'Myra';

    document.body.classList.add('layout-tommel', 'page-report');
    const doCommit = vi.fn();
    const state = {
      observations: [],
      selectedSpecies: { taxonName: 'Blåveis', nynorsk: 'blåveis' },
      selectedSpeciesGroup: '1',
      groupLists: {
        activities: [],
        stages: [
          { label: 'Hvilestadium', value: '34' },
          { label: 'Knoppskyting', value: '35' },
          { label: 'Fullt utviklede blad', value: '36' },
          { label: 'Blomsterknopper', value: '37' },
          { label: 'Blomstring', value: '38' },
          { label: 'Avblomstret', value: '39' },
          { label: 'I frukt', value: '40' },
        ],
        units: [{ label: 'Planter', value: '1' }],
      },
    };
    initFeltLayout(state, dom, { doCommit });

    const stageGrid = document.getElementById('felt-stage-grid');
    expect(stageGrid).not.toBeNull();
    expect(stageGrid.hidden).toBe(false);
    expect(document.getElementById('felt-attr-row').classList.contains('is-stage-pills-mode')).toBe(true);

    const stageRows = Array.from(stageGrid.querySelectorAll('.felt-activity-row'));
    expect(stageRows).toHaveLength(1);
    expect(stageRows[0].querySelectorAll('.felt-stage-btn')).toHaveLength(6);

    // +-lenkje til livsstadium-innstillingane heilt til høgre i rada
    const addLink = stageRows[0].querySelector('.felt-act-add-btn');
    expect(addLink).not.toBeNull();
    expect(addLink.getAttribute('href')).toContain('/aktivitetsknappar.html?modus=stadium&gruppe=1');
    expect(stageRows[0].lastElementChild).toBe(addLink);

    // Trykk på ein livsstadium-knapp vel/avvel utan å registrera med ein gong
    const bloomBtn = stageGrid.querySelector('[data-felt-stage-nb="Blomstring"]');
    expect(bloomBtn).not.toBeNull();
    bloomBtn.click();
    expect(dom.ageSelect.value).toBe('Blomstring');
    expect(bloomBtn.getAttribute('aria-pressed')).toBe('true');
    expect(doCommit).not.toHaveBeenCalled();

    bloomBtn.click();
    expect(dom.ageSelect.value).toBe('');
    expect(bloomBtn.getAttribute('aria-pressed')).toBe('false');

    // «Fleire livsstadium» ligg rett til venstre for «Eining»
    const extraRow = document.getElementById('felt-group-extra-row');
    const stageMoreBtn = document.getElementById('felt-btn-stage-more');
    const unitBtn = document.getElementById('felt-btn-unit');
    expect(extraRow.hidden).toBe(false);
    expect(stageMoreBtn.hidden).toBe(false);
    expect(stageMoreBtn.nextElementSibling).toBe(unitBtn);

    // Klikk på «Fleire livsstadium» opnar arket med alle stadia og oppdaterer #age
    stageMoreBtn.click();
    await Promise.resolve();
    const list = document.getElementById('felt-all-stages-list');
    expect(list).not.toBeNull();
    const restBtn = list.querySelector('[data-stage-val="Hvilestadium"]');
    expect(restBtn).not.toBeNull();
    restBtn.click();
    expect(dom.ageSelect.value).toBe('Hvilestadium');
    expect(doCommit).not.toHaveBeenCalled();
  });

  it('viser heile ordet Medobservatørar/Medobservatører for karplantar, sopp, mosar, lav og algar, og byter plass på knappane for resten', () => {
    const fullGroups = ['1', '4', '2', '3', '5'];
    for (const gid of fullGroups) {
      const dom = buildReportDom();
      document.body.classList.add('layout-tommel', 'page-report');
      initFeltLayout(
        { observations: [], selectedSpeciesGroup: gid, groupLists: { activities: [] } },
        dom,
        { doCommit: vi.fn() }
      );
      const medobsBtn = document.getElementById('felt-btn-medobs');
      expect(medobsBtn.textContent.trim()).toMatch(/^Medobservatør(ar|er)$/);
      expect(document.getElementById('felt-act-more').hidden).toBe(true);
    }

    const otherGroups = ['8', '11', '9', '14', '7'];
    for (const gid of otherGroups) {
      const dom = buildReportDom();
      document.body.classList.add('layout-tommel', 'page-report');
      initFeltLayout(
        { observations: [], selectedSpeciesGroup: gid, groupLists: { activities: [{ label: 'Stasjonær', value: '23' }] } },
        dom,
        { doCommit: vi.fn() }
      );
      const leftActBtns = Array.from(document.querySelectorAll('#felt-activity-left > .felt-rail-btn'));
      expect(leftActBtns.map((b) => b.id)).toEqual(['felt-act-more', 'felt-btn-medobs']);
      expect(document.getElementById('felt-btn-medobs').textContent.trim()).toBe('Medobs');
    }
  });

  it('synkroniserer aktivitetsknappar, kjønn/eining og offentleg lokalitet i tommelmodus ved speciesgroup:switched', () => {
    document.body.classList.add('layout-tommel', 'page-report');
    const dom = buildMammalReportDom();
    dom.placeInput.value = 'Øygarden fuglestasjon';
    const appState = {
      observations: [],
      selectedSpeciesGroup: '8',
      selectedSpecies: { taxonName: 'Kjøttmeis', speciesGroupId: '8' },
      currentPlaceName: 'Øygarden fuglestasjon',
      currentPlaceId: 777,
      currentPlaceCoords: { lat: 60.5, lon: 4.8, isSite: true, isMine: false, isPrivate: false },
      groupMeta: { id: '8', nameNb: 'Fugler', icon: '🦉', defaultPills: [] },
      groupLists: { activities: [{ label: 'Stasjonær', value: '23' }] },
    };

    initFeltLayout(appState, dom, {
      getSpeciesGroup: () => appState.selectedSpeciesGroup,
      getSpeciesGroups: () => ['8', '14', '4'],
      doCommit: vi.fn(),
    });

    // Byt til Fisk ('14')
    appState.selectedSpeciesGroup = '14';
    appState.selectedSpecies = { taxonName: 'Paddetorsk', speciesGroupId: '14' };
    appState.groupLists = {
      activities: [{ label: 'Gytende', value: '50' }],
      stages: [{ label: 'Voksen' }],
      genders: [{ label: 'Hann' }, { label: 'Hunn' }],
      units: [{ label: 'Individ', selected: true }],
      discoveryMethods: [{ label: 'Observasjon', selected: true }],
    };
    dom.activitySelect.innerHTML = '<option value="">Ikke oppgitt</option><option value="50" data-canonical-label="Gytende">Gytende</option>';
    dom.unitSelect.innerHTML = '<option value="">Ikke oppgitt</option><option value="Individ" selected>Individ</option>';
    dom.discoveryMethodSelect.innerHTML = '<option value="">Ikke oppgitt</option><option value="Observasjon" selected>Observasjon</option>';
    document.dispatchEvent(new CustomEvent('speciesgroup:switched', {
      detail: { groupId: '14', groupMeta: { id: '14', nameNb: 'Fisker', defaultPills: [{ label: 'Gytende', value: '50' }] }, groupLists: appState.groupLists },
    }));

    expect(document.getElementById('felt-btn-unit').hidden).toBe(false);
    expect(document.getElementById('felt-btn-method').hidden).toBe(false);
    // Offentleg fuglelokalitet skal IKKJE få (Privat)-suffiks når '8' er med i fleirval
    expect(document.getElementById('loc-pinned-name').textContent).toBe('Øygarden fuglestasjon');

    // Byt til Sopp ('4') utan aktivitetar -> "Registrer funn"
    appState.selectedSpeciesGroup = '4';
    appState.selectedSpecies = { taxonName: 'Spiss fleinsopp', speciesGroupId: '4' };
    appState.groupLists = {
      activities: [],
      stages: [],
      genders: [],
      units: [{ label: 'Fruktlegeme', selected: true }],
      discoveryMethods: [],
    };
    dom.activitySelect.innerHTML = '<option value="">Ikke oppgitt</option>';
    dom.genderSelect.innerHTML = '<option value="">Ikke oppgitt</option>';
    document.dispatchEvent(new CustomEvent('speciesgroup:switched', {
      detail: { groupId: '4', groupMeta: { id: '4', nameNb: 'Sopp', defaultPills: [] }, groupLists: appState.groupLists },
    }));

    const registerBtn = document.querySelector('#felt-activity-grid .felt-act-btn');
    expect(registerBtn).not.toBeNull();
    expect(registerBtn.textContent).toMatch(/Registrer/);
    expect(document.getElementById('felt-gender-group').hidden).toBe(true);
  });

  it('viser alltid både grøne og gule lokalitetar på minikartet når fugl er avhuka i fleirval, og skjuler grøne når fugl ikkje er avhuka', async () => {
    const plottedDots = [];
    const layerGroupMock = vi.fn(() => {
      const grp = { clearLayers: vi.fn() };
      grp.addTo = vi.fn(() => grp);
      return grp;
    });
    const circleMarkerMock = vi.fn((latlng, opts) => {
      plottedDots.push({ latlng, fillColor: opts?.fillColor });
      const marker = {
        bindTooltip: vi.fn(),
        on: vi.fn(),
      };
      marker.addTo = vi.fn(() => marker);
      return marker;
    });
    const mapMock = vi.fn(() => ({
      setView: vi.fn(),
      invalidateSize: vi.fn(),
      getZoom: () => 15,
      getCenter: () => ({ lat: 60.5, lng: 4.8 }),
    }));
    window.L = {
      map: mapMock,
      tileLayer: vi.fn(() => ({ addTo: vi.fn() })),
      layerGroup: layerGroupMock,
      circleMarker: circleMarkerMock,
      circle: vi.fn(() => ({ addTo: vi.fn() })),
      polygon: vi.fn(() => ({ addTo: vi.fn(() => ({ getBounds: vi.fn() })) })),
    };

    try {
      document.body.classList.add('layout-tommel', 'page-report');
      const dom = buildMammalReportDom();
      dom.placeInput.value = 'Herdla';
      const greenPublicSite = { id: 777, name: 'Herdla', lat: 60.55, lon: 4.95, isMine: false, isPrivate: false };
      const otherPublicSite = { id: 778, name: 'Skogsøy', lat: 60.56, lon: 4.96, isMine: false, isPrivate: false };
      const ownPrivateSite = { id: 888, name: 'Min hage', lat: 60.54, lon: 4.94, isMine: true, isPrivate: true };
      let checkedGroups = ['8', '14', '4'];
      const appState = {
        observations: [],
        selectedSpeciesGroup: '8',
        selectedSpecies: null,
        currentPlaceName: 'Herdla',
        currentPlaceId: 777,
        currentPlaceCoords: { lat: 60.55, lon: 4.95, isSite: true, isMine: false, isPrivate: false },
        currentAoSites: [greenPublicSite, ownPrivateSite],
        lastBboxSites: [greenPublicSite, otherPublicSite, ownPrivateSite],
        unfilteredAoSites: [greenPublicSite, otherPublicSite, ownPrivateSite],
        groupMeta: { id: '8', nameNb: 'Fugler', icon: '🦉', defaultPills: [] },
        groupLists: { activities: [{ label: 'Stasjonær', value: '23' }] },
      };

      initFeltLayout(appState, dom, {
        getSpeciesGroup: () => appState.selectedSpeciesGroup,
        getSpeciesGroups: () => checkedGroups,
        doCommit: vi.fn(),
      });
      await Promise.resolve();
      await Promise.resolve();

      // På fugl ('8') skal både offentleg grøn (Skogsøy) og eigen privat gul (Min hage) teiknast
      expect(plottedDots.some((d) => d.latlng[0] === 60.56)).toBe(true);
      expect(plottedDots.some((d) => d.latlng[0] === 60.54)).toBe(true);

      // Byt til Fisk ('14') medan fugl ('8') framleis er avhuka i fleirval -> både grøne og gule skal framleis visast
      plottedDots.length = 0;
      appState.selectedSpeciesGroup = '14';
      appState.selectedSpecies = { taxonName: 'Havpadde', speciesGroupId: '14' };
      appState.currentPlaceName = '';
      appState.currentPlaceId = null;
      appState.currentPlaceCoords = null;
      dom.placeInput.value = '';
      appState.groupLists = { activities: [{ label: 'Gytende', value: '50' }] };
      document.dispatchEvent(new CustomEvent('speciesgroup:switched', {
        detail: { groupId: '14', groupMeta: { id: '14', nameNb: 'Fisker', defaultPills: [] }, groupLists: appState.groupLists },
      }));

      expect(plottedDots.some((d) => d.latlng[0] === 60.54)).toBe(true);
      expect(plottedDots.some((d) => d.latlng[0] === 60.55)).toBe(true);
      expect(plottedDots.some((d) => d.latlng[0] === 60.56)).toBe(true);
      expect(document.getElementById('felt-site-empty-card').style.display).toBe('flex');

      // Fjern fugl ('8') frå dei avhuka fleirvalsgruppene -> berre eigen privat (60.54) skal teiknast
      plottedDots.length = 0;
      checkedGroups = ['14', '4'];
      appState.currentAoSites = [ownPrivateSite];
      document.dispatchEvent(new CustomEvent('species-groups:changed', {
        detail: { checkedIds: checkedGroups, multiSelect: true },
      }));

      expect(plottedDots.some((d) => d.latlng[0] === 60.54)).toBe(true);
      expect(plottedDots.some((d) => d.latlng[0] === 60.55)).toBe(false);
      expect(plottedDots.some((d) => d.latlng[0] === 60.56)).toBe(false);

      // Huk av fugl ('8') att i fleirval (sjølv om aktiv gruppe framleis er '14') -> grøne kjem straks tilbake
      plottedDots.length = 0;
      checkedGroups = ['8', '14', '4'];
      appState.currentAoSites = [greenPublicSite, otherPublicSite, ownPrivateSite];
      document.dispatchEvent(new CustomEvent('species-groups:changed', {
        detail: { checkedIds: checkedGroups, multiSelect: true },
      }));

      expect(plottedDots.some((d) => d.latlng[0] === 60.55)).toBe(true);
      expect(plottedDots.some((d) => d.latlng[0] === 60.56)).toBe(true);
      expect(plottedDots.some((d) => d.latlng[0] === 60.54)).toBe(true);
    } finally {
      delete window.L;
    }
  });

  it('let aldri grøne eller uavklarte lokalitetar sjå ut som private i farge eller tekst, og viser både eigne og andres private (ved innstilling på) samt offentlege ved fugl', async () => {
    const plottedDots = [];
    const layerGroupMock = vi.fn(() => {
      const grp = { clearLayers: vi.fn() };
      grp.addTo = vi.fn(() => grp);
      return grp;
    });
    const circleMarkerMock = vi.fn((latlng, opts) => {
      plottedDots.push({ latlng, fillColor: opts?.fillColor });
      const marker = { bindTooltip: vi.fn(), on: vi.fn() };
      marker.addTo = vi.fn(() => marker);
      return marker;
    });
    const mapMock = vi.fn(() => ({
      setView: vi.fn(),
      invalidateSize: vi.fn(),
      getZoom: () => 15,
      getCenter: () => ({ lat: 60.5, lng: 4.8 }),
    }));
    window.L = {
      map: mapMock,
      tileLayer: vi.fn(() => ({ addTo: vi.fn() })),
      layerGroup: layerGroupMock,
      circleMarker: circleMarkerMock,
      circle: vi.fn(() => ({ addTo: vi.fn() })),
      polygon: vi.fn(() => ({ addTo: vi.fn(() => ({ getBounds: vi.fn() })) })),
    };

    try {
      localStorage.setItem('showPrivateSitesOnMap', '1');
      document.body.classList.add('layout-tommel', 'page-report');
      const dom = buildMammalReportDom();
      dom.placeInput.value = 'Herdla';
      const greenPublicSite = { id: 901, name: 'Herdla', lat: 60.55, lon: 4.95, isMine: false, isPrivate: false };
      const ownPrivateSite = { id: 902, name: 'Min hage', lat: 60.54, lon: 4.94, isMine: true, isPrivate: true };
      const otherPrivateSite = { id: 903, name: 'Naboens hage', lat: 60.53, lon: 4.93, isMine: false, isPrivate: true };
      const otherPublicSite = { id: 904, name: 'Skogsøy', lat: 60.56, lon: 4.96, isMine: false, isPrivate: false };
      const appState = {
        observations: [],
        selectedSpeciesGroup: '14',
        selectedSpecies: { taxonName: 'Havpadde', speciesGroupId: '14' },
        currentPlaceName: 'Herdla',
        currentPlaceId: 999999,
        currentPlaceCoords: null,
        currentAoSites: [greenPublicSite, ownPrivateSite, otherPrivateSite, otherPublicSite],
        lastBboxSites: [greenPublicSite, ownPrivateSite, otherPrivateSite, otherPublicSite],
        unfilteredAoSites: [greenPublicSite, ownPrivateSite, otherPrivateSite, otherPublicSite],
        groupMeta: { id: '14', nameNb: 'Fisker', icon: '🐟', defaultPills: [] },
        groupLists: { activities: [{ label: 'Gyting', value: '50' }] },
      };

      initFeltLayout(appState, dom, {
        getSpeciesGroup: () => appState.selectedSpeciesGroup,
        getSpeciesGroups: () => ['8', '14'],
        doCommit: vi.fn(),
      });
      await Promise.resolve();
      await Promise.resolve();

      // Sjølv med ikkje-fugl gruppe og uavklarte koordinatar skal namnet ikkje få (Privat) eller gul farge
      const locPinned = document.getElementById('loc-pinned');
      expect(document.getElementById('loc-pinned-name').textContent).toBe('Herdla');
      expect(locPinned.style.getPropertyValue('--felt-pinned-site-color')).toBe('#22c55e');

      // Når fugleart ('8') blir valt skal offentleg grøn, eigen privat og andres private (når innstilling er på) alle visast
      plottedDots.length = 0;
      appState.selectedSpeciesGroup = '8';
      appState.selectedSpecies = { taxonName: 'Kjøttmeis', speciesGroupId: '8' };
      appState.currentPlaceId = 901;
      appState.currentPlaceCoords = { lat: 60.55, lon: 4.95, isSite: true, isMine: false, isPrivate: false };
      document.dispatchEvent(new CustomEvent('speciesgroup:switched', {
        detail: { groupId: '8', groupMeta: { id: '8', nameNb: 'Fugler', defaultPills: [] }, groupLists: { activities: [] } },
      }));

      expect(plottedDots.some((d) => d.latlng[0] === 60.56 && d.fillColor === '#22c55e')).toBe(true);
      expect(plottedDots.some((d) => d.latlng[0] === 60.54 && d.fillColor === '#eab308')).toBe(true);
      expect(plottedDots.some((d) => d.latlng[0] === 60.53 && d.fillColor === '#eab308')).toBe(true);
    } finally {
      localStorage.removeItem('showPrivateSitesOnMap');
      delete window.L;
    }
  });

  it('viser tydeleg fade og rulleindikator på høgre side når kokpiten blir skubba ned (t.d. av sjeldenheitsvarsel)', () => {
    const feltCss = fs.readFileSync(
      path.resolve(process.cwd(), 'public/css/8-felt-layout.css'),
      'utf8',
    );
    expect(feltCss).toContain('.felt-cockpit-grid[data-mer-nede]');
    expect(feltCss).toContain('.felt-cockpit-grid[data-mer-oppe]');
    expect(feltCss).toContain('.felt-cockpit-grid[data-mer-oppe][data-mer-nede]');
    expect(feltCss).toContain('.felt-cockpit-scroll-track');
    expect(feltCss).toContain('.felt-cockpit-scroll-thumb');

    document.body.classList.add('layout-tommel', 'page-report');
    const dom = buildReportDom();
    const state = {
      observations: [],
      selectedSpecies: { taxonName: 'Hoggormfisk', nynorsk: 'hoggormfisk' },
      selectedSpeciesGroup: '8',
    };
    initFeltLayout(state, dom, { doCommit: vi.fn() });

    const wrap = document.getElementById('felt-cockpit-scroll-wrap');
    const grid = document.getElementById('felt-cockpit-grid');
    const track = document.getElementById('felt-cockpit-scroll-track');
    const thumb = document.getElementById('felt-cockpit-scroll-thumb');
    expect(wrap).not.toBeNull();
    expect(grid.parentElement).toBe(wrap);
    expect(track.parentElement).toBe(wrap);
    expect(track.hidden).toBe(true);

    // Utan overflyt: ingen fade og ingen rulleindikator
    Object.defineProperty(grid, 'clientHeight', { configurable: true, value: 300 });
    Object.defineProperty(grid, 'scrollHeight', { configurable: true, value: 300 });
    grid.scrollTop = 0;
    grid.dispatchEvent(new Event('scroll'));
    expect(grid.hasAttribute('data-mer-oppe')).toBe(false);
    expect(grid.hasAttribute('data-mer-nede')).toBe(false);
    expect(track.hidden).toBe(true);

    // Når sjeldenheitsvarsel skubbar ned kokpiten (overflyt i botn)
    Object.defineProperty(grid, 'clientHeight', { configurable: true, value: 200 });
    Object.defineProperty(grid, 'scrollHeight', { configurable: true, value: 400 });
    grid.scrollTop = 0;
    grid.dispatchEvent(new Event('scroll'));
    expect(grid.hasAttribute('data-mer-oppe')).toBe(false);
    expect(grid.hasAttribute('data-mer-nede')).toBe(true);
    expect(track.hidden).toBe(false);
    expect(parseFloat(thumb.style.height)).toBeCloseTo(50, 1);
    expect(parseFloat(thumb.style.top)).toBeCloseTo(0, 1);

    // Rulla til midten: fade oppe og nede
    grid.scrollTop = 100;
    grid.dispatchEvent(new Event('scroll'));
    expect(grid.hasAttribute('data-mer-oppe')).toBe(true);
    expect(grid.hasAttribute('data-mer-nede')).toBe(true);
    expect(parseFloat(thumb.style.top)).toBeCloseTo(25, 1);

    // Rulla heilt til botnen: berre fade oppe
    grid.scrollTop = 200;
    grid.dispatchEvent(new Event('scroll'));
    expect(grid.hasAttribute('data-mer-oppe')).toBe(true);
    expect(grid.hasAttribute('data-mer-nede')).toBe(false);
    expect(parseFloat(thumb.style.top)).toBeCloseTo(50, 1);
  });

  it('normaliserer alle valde polygonringar til moturs rekkjefølgje så stipla linje alltid går medurs', async () => {
    const polygonRecords = [];
    const layerGroupMock = vi.fn(() => {
      const group = {
        addTo: vi.fn(() => group),
        clearLayers: vi.fn(),
        getLayers: vi.fn(() => []),
      };
      return group;
    });
    const mapMock = vi.fn(() => ({
      setView: vi.fn(),
      flyTo: vi.fn(),
      fitBounds: vi.fn(),
      invalidateSize: vi.fn(),
      removeLayer: vi.fn(),
      getZoom: () => 15,
      getCenter: () => ({ lat: 60.05, lng: 5.05 }),
      on: vi.fn(),
      createPane: vi.fn(() => ({ style: {} })),
      getPane: vi.fn(() => ({ style: {} })),
    }));
    const polygonMock = vi.fn((latlngs, opts) => {
      const layer = {
        latlngs,
        opts,
        addTo: vi.fn(() => layer),
        on: vi.fn(),
        getBounds: vi.fn(() => ({ isValid: () => true })),
      };
      polygonRecords.push(layer);
      return layer;
    });
    window.L = {
      map: mapMock,
      tileLayer: vi.fn(() => ({ addTo: vi.fn() })),
      layerGroup: layerGroupMock,
      circleMarker: vi.fn(() => ({ addTo: vi.fn(() => ({})) })),
      circle: vi.fn(() => ({ addTo: vi.fn(() => ({})) })),
      polygon: polygonMock,
    };

    try {
      // GeoJSON-koordinatar er [lon, lat]
      const cwPolygon = [
        [5.0, 60.1], // NW
        [5.1, 60.1], // NE
        [5.1, 60.0], // SE
        [5.0, 60.0], // SW
      ];
      const ccwPolygon = [
        [5.0, 60.0], // SW
        [5.1, 60.0], // SE
        [5.1, 60.1], // NE
        [5.0, 60.1], // NW
      ];
      const closedCwPolygon = [...cwPolygon, cwPolygon[0]];

      const runWithPolygon = async (poly, id) => {
        polygonRecords.length = 0;
        document.body.innerHTML = '';
        document.body.classList.add('layout-tommel', 'page-report');
        const dom = buildReportDom();
        dom.placeInput.value = `Testlok ${id}`;
        const state = {
          observations: [],
          selectedSpeciesGroup: '8',
          currentPlaceName: `Testlok ${id}`,
          currentPlaceId: id,
          currentPlaceCoords: { lat: 60.05, lon: 5.05, isSite: true, polygon: poly },
          currentAoSites: [
            { id, name: `Testlok ${id}`, lat: 60.05, lon: 5.05, polygon: poly },
          ],
        };
        initFeltLayout(state, dom, { doCommit: vi.fn() });
        await Promise.resolve();
        await Promise.resolve();
        const marchList = polygonRecords.filter((p) => p.opts?.className === 'felt-site-polygon-march');
        return marchList[marchList.length - 1]?.latlngs;
      };

      // Medurs polygon blir snudd til moturs [SW, SE, NE, NW]
      expect(await runWithPolygon(cwPolygon, 99123)).toEqual([
        [60.0, 5.0],
        [60.0, 5.1],
        [60.1, 5.1],
        [60.1, 5.0],
      ]);

      // Moturs polygon blir ståande uendra [SW, SE, NE, NW]
      expect(await runWithPolygon(ccwPolygon, 99124)).toEqual([
        [60.0, 5.0],
        [60.0, 5.1],
        [60.1, 5.1],
        [60.1, 5.0],
      ]);

      // Lukka medurs ring blir snudd til lukka moturs ring [NW, SW, SE, NE, NW]
      expect(await runWithPolygon(closedCwPolygon, 99125)).toEqual([
        [60.1, 5.0],
        [60.0, 5.0],
        [60.0, 5.1],
        [60.1, 5.1],
        [60.1, 5.0],
      ]);
    } finally {
      delete window.L;
    }
  });

  it('markerer gammal tekst tydeleg med bakgrunnsmarkering når brukaren trykkjer i søkjefeltet for å skriva ny art', () => {
    document.body.classList.add('layout-tommel', 'page-report');
    const dom = buildReportDom();
    dom.input.value = 'kråke';
    dom.input.classList.add('species-selected');
    const state = {
      observations: [],
      selectedSpecies: { taxonName: 'Kråke', nynorsk: 'kråke' },
    };
    initFeltLayout(state, dom, {});

    const selectionEl = document.querySelector('.felt-search-selection');
    const caretEl = document.querySelector('.felt-search-caret');
    const kbWrap = document.getElementById('felt-thumb-kb');
    expect(selectionEl).not.toBeNull();
    expect(selectionEl.hidden).toBe(true);

    // Trykk i søkjefeltet (pointerdown + pointerup + click, slik nettlesaren gjer)
    dom.input.getBoundingClientRect = () => ({ left: 40, top: 100, width: 200, height: 38, right: 240, bottom: 138 });
    const firePtr = (type, clientX) => {
      const ev = new Event(type, { bubbles: true, cancelable: true });
      ev.pointerId = 1;
      ev.pointerType = 'touch';
      ev.clientX = clientX;
      ev.clientY = 115;
      return ev;
    };
    dom.input.dispatchEvent(firePtr('pointerdown', 65));
    window.dispatchEvent(firePtr('pointerup', 65));
    dom.input.dispatchEvent(new MouseEvent('click', { clientX: 65, clientY: 115, bubbles: true, cancelable: true }));

    expect(kbWrap.hidden).toBe(false);
    expect(dom.input.dataset.pendingClear).toBe('true');
    expect(dom.input.classList.contains('is-marked')).toBe(true);
    expect(selectionEl.hidden).toBe(false);
    expect(parseFloat(selectionEl.style.width)).toBeGreaterThan(0);
    expect(caretEl.hidden).toBe(true);

    // Eit nytt kort trykk medan teksten framleis er markert beheld markeringa (t.d. etter automatisk tastaturopning)
    dom.input.dispatchEvent(firePtr('pointerdown', 65));
    window.dispatchEvent(firePtr('pointerup', 65));
    dom.input.dispatchEvent(new MouseEvent('click', { clientX: 65, clientY: 115, bubbles: true, cancelable: true }));
    expect(dom.input.dataset.pendingClear).toBe('true');
    expect(dom.input.classList.contains('is-marked')).toBe(true);
    expect(selectionEl.hidden).toBe(false);

    // Fyrste bokstav på tastaturet erstattar heile «kråke» og fjernar markeringa
    kbWrap.querySelector('[data-kb-key="s"]').click();
    expect(dom.input.value).toBe('s');
    expect(dom.input.dataset.pendingClear).toBeUndefined();
    expect(dom.input.classList.contains('is-marked')).toBe(false);
    expect(selectionEl.hidden).toBe(true);
    expect(caretEl.hidden).toBe(false);
  });

  it('markerer òg gammal ikkje-vald søkjetekst når tastaturet var lukka og søkjefeltet blir trykt på', () => {
    document.body.classList.add('layout-tommel', 'page-report');
    const dom = buildReportDom();
    const ctrl = initFeltLayout({ observations: [], selectedSpecies: null }, dom, {});

    const kbWrap = document.getElementById('felt-thumb-kb');
    const selectionEl = document.querySelector('.felt-search-selection');

    // Skriv inn ein tekst, flytta markør og lukk tastaturet
    dom.input.click();
    kbWrap.querySelector('[data-kb-key="g"]').click();
    kbWrap.querySelector('[data-kb-key="r"]').click();
    ctrl.closeKeyboard();
    expect(kbWrap.hidden).toBe(true);

    // Trykk i søkjefeltet att -> gammal tekst blir markert og klar for utskifting
    dom.input.click();
    expect(kbWrap.hidden).toBe(false);
    expect(dom.input.dataset.pendingClear).toBe('true');
    expect(dom.input.classList.contains('is-marked')).toBe(true);
    expect(selectionEl.hidden).toBe(false);

    kbWrap.querySelector('[data-kb-key="k"]').click();
    expect(dom.input.value).toBe('k');
    expect(selectionEl.hidden).toBe(true);
  });

  it('hentar og teiknar grøne lokalitetar automatisk på minikartet når ein byter tilbake til fugl utan offentleg lokalitetslager', async () => {
    const plottedDots = [];
    const layerGroupMock = vi.fn(() => {
      const grp = { clearLayers: vi.fn() };
      grp.addTo = vi.fn(() => grp);
      return grp;
    });
    const circleMarkerMock = vi.fn((latlng, opts) => {
      plottedDots.push({ latlng, fillColor: opts?.fillColor });
      const marker = { bindTooltip: vi.fn(), on: vi.fn() };
      marker.addTo = vi.fn(() => marker);
      return marker;
    });
    const mapMock = vi.fn(() => ({
      setView: vi.fn(),
      invalidateSize: vi.fn(),
      getZoom: () => 15,
      getCenter: () => ({ lat: 60.55, lng: 4.95 }),
    }));
    window.L = {
      map: mapMock,
      tileLayer: vi.fn(() => ({ addTo: vi.fn() })),
      layerGroup: layerGroupMock,
      circleMarker: circleMarkerMock,
      circle: vi.fn(() => ({ addTo: vi.fn() })),
      polygon: vi.fn(() => ({ addTo: vi.fn(() => ({ getBounds: vi.fn() })) })),
    };

    const fetchedGreenSite = { id: 701, name: 'Herdla grøn', lat: 60.552, lon: 4.952, isMine: false, isPrivate: false };
    fetchAoSitesMock.mockResolvedValueOnce([fetchedGreenSite]);
    const loadedEvents = [];
    const onLoaded = (e) => loadedEvents.push(e.detail);
    document.addEventListener('felt:mini-map-sites-loaded', onLoaded);

    try {
      document.body.classList.add('layout-tommel', 'page-report');
      const dom = buildMammalReportDom();
      dom.placeInput.value = '';
      const ownPrivateSite = { id: 888, name: 'Min hage', lat: 60.54, lon: 4.94, isMine: true, isPrivate: true };
      const appState = {
        observations: [],
        selectedSpeciesGroup: '14',
        selectedSpecies: null,
        currentPlaceName: '',
        currentPlaceId: null,
        currentPlaceCoords: null,
        currentAoSites: [ownPrivateSite],
        lastBboxSites: [],
        unfilteredAoSites: [],
        groupMeta: { id: '14', nameNb: 'Fisker', icon: '🐟', defaultPills: [] },
        groupLists: { activities: [{ label: 'Gyting', value: '50' }] },
      };

      initFeltLayout(appState, dom, {
        getSpeciesGroup: () => appState.selectedSpeciesGroup,
        getSpeciesGroups: () => ['8', '14'],
        doCommit: vi.fn(),
      });
      await Promise.resolve();
      await Promise.resolve();

      // Startar på Fisk -> berre privat (60.54), ingen grøne henta
      expect(plottedDots.some((d) => d.latlng[0] === 60.54)).toBe(true);
      expect(plottedDots.some((d) => d.latlng[0] === 60.552)).toBe(false);

      // Byt til Fugl ('8') -> hentar offentlege lokalitetar og teiknar grøn (60.552)
      plottedDots.length = 0;
      appState.selectedSpeciesGroup = '8';
      appState.groupLists = { activities: [{ label: 'Stasjonær', value: '23' }] };
      document.dispatchEvent(new CustomEvent('speciesgroup:switched', {
        detail: { groupId: '8', groupMeta: { id: '8', nameNb: 'Fugler', defaultPills: [] }, groupLists: appState.groupLists },
      }));

      await vi.waitFor(() => {
        expect(fetchAoSitesMock).toHaveBeenCalled();
        expect(plottedDots.some((d) => d.latlng[0] === 60.552 && d.fillColor === '#22c55e')).toBe(true);
        expect(loadedEvents.some((ev) => ev && ev.count === 1)).toBe(true);
      });
    } finally {
      document.removeEventListener('felt:mini-map-sites-loaded', onLoaded);
      delete window.L;
    }
  });

  it('let brukaren skriva inn art og stilla inn felt før lokalitet er vald, og kallar doCommit utan å opna tastatur ved lagringsforsøk', () => {
    document.body.classList.add('layout-tommel', 'page-report');
    const dom = buildReportDom();
    dom.placeInput.value = '';
    const state = {
      observations: [],
      selectedSpecies: null,
      selectedSpeciesGroup: '8',
      currentPlaceName: '',
    };
    const doCommit = vi.fn();

    const ctrl = initFeltLayout(state, dom, { doCommit });

    // Artssøk er ope før lokalitet er vald: tommeltastatur opnar ved trykk
    dom.input.click();
    const kbWrap = document.getElementById('felt-thumb-kb');
    expect(kbWrap.hidden).toBe(false);
    expect(dom.input.disabled).toBe(false);

    // Vel art før lokalitet er vald -> tal, stadium, kjønn og aktivitet blir låste opp
    state.selectedSpecies = { taxonId: 4221, taxonName: 'Svarttrost', nynorsk: 'svarttrast', speciesGroupId: '8' };
    dom.input.value = 'svarttrast';
    document.dispatchEvent(new CustomEvent('species:selected', { detail: { species: state.selectedSpecies } }));
    ctrl.syncAll();

    const countCockpit = document.getElementById('felt-count-cockpit');
    const actBlock = document.getElementById('felt-activity-block');
    expect(countCockpit.classList.contains('is-disabled')).toBe(false);
    expect(actBlock.classList.contains('is-disabled')).toBe(false);

    // Juster tal før lokalitet er vald
    countCockpit.querySelector('[data-felt-count="3"]').click();
    expect(dom.countInput.value).toBe('3');

    // Prøv å lagra via aktivitetspill utan lokalitet -> kallar doCommit og held tastatur lukka
    const pill = document.querySelector('#felt-activity-grid [data-felt-act-nb]');
    expect(pill).not.toBeNull();
    pill.click();

    expect(doCommit).toHaveBeenCalledTimes(1);
    expect(kbWrap.hidden).toBe(true);
    expect(state.selectedSpecies?.taxonId).toBe(4221);
  });

  it('held grøne og gule lokalitetar synlege når pattedyr er valt og fugl er avhuka i fleirval, men skjuler grøne når fugl ikkje er avhuka', async () => {
    const plottedDots = [];
    const layerGroupMock = vi.fn(() => {
      const grp = { clearLayers: vi.fn() };
      grp.addTo = vi.fn(() => grp);
      return grp;
    });
    const circleMarkerMock = vi.fn((latlng, opts) => {
      plottedDots.push({ latlng, fillColor: opts?.fillColor });
      const marker = { bindTooltip: vi.fn(), on: vi.fn() };
      marker.addTo = vi.fn(() => marker);
      return marker;
    });
    window.L = {
      map: vi.fn(() => ({
        setView: vi.fn(),
        invalidateSize: vi.fn(),
        getZoom: () => 15,
        getCenter: () => ({ lat: 60.55, lng: 4.95 }),
      })),
      tileLayer: vi.fn(() => ({ addTo: vi.fn() })),
      layerGroup: layerGroupMock,
      circleMarker: circleMarkerMock,
      circle: vi.fn(() => ({ addTo: vi.fn() })),
      polygon: vi.fn(() => ({ addTo: vi.fn(() => ({ getBounds: vi.fn() })) })),
    };

    try {
      document.body.classList.add('layout-tommel', 'page-report');
      const dom = buildReportDom();
      dom.placeInput.value = '';
      const greenSite = { id: 701, name: 'Herdla grøn', lat: 60.552, lon: 4.952, isMine: false, isPrivate: false };
      const ownPrivateSite = { id: 888, name: 'Min hage', lat: 60.54, lon: 4.94, isMine: true, isPrivate: true };
      const othersPrivateSite = { id: 999, name: 'Nabo privat', lat: 60.545, lon: 4.945, isMine: false, isPrivate: true };
      localStorage.setItem('showPrivateSitesOnMap', '1');
      let checkedGroups = ['8', '11'];

      const appState = {
        observations: [],
        selectedSpeciesGroup: '8',
        selectedSpecies: null,
        currentPlaceName: '',
        currentPlaceId: null,
        currentPlaceCoords: null,
        currentAoSites: [greenSite, ownPrivateSite, othersPrivateSite],
        lastBboxSites: [greenSite, ownPrivateSite, othersPrivateSite],
        unfilteredAoSites: [greenSite, ownPrivateSite, othersPrivateSite],
      };

      initFeltLayout(appState, dom, {
        getSpeciesGroup: () => appState.selectedSpeciesGroup,
        getSpeciesGroups: () => checkedGroups,
        doCommit: vi.fn(),
      });
      await Promise.resolve();
      await Promise.resolve();

      // Fugl ('8') før lokalitet -> viser både grøn (60.552), eigen privat gul (60.54) og andre sin privat (60.545)
      expect(plottedDots.some((d) => d.latlng[0] === 60.552 && d.fillColor === '#22c55e')).toBe(true);
      expect(plottedDots.some((d) => d.latlng[0] === 60.54)).toBe(true);
      expect(plottedDots.some((d) => d.latlng[0] === 60.545)).toBe(true);

      // Brukar registrerer eitt pattedyr ('11') medan fugl ('8') framleis er avhuka i fleirval ->
      // både ålmenne (grøne) og eigne private (gule) lokalitetar skal framleis visast
      plottedDots.length = 0;
      appState.selectedSpeciesGroup = '11';
      appState.selectedSpecies = { taxonId: 9001, taxonName: 'Elg', speciesGroupId: '11' };
      appState.groupLists = { activities: [{ label: 'Sett', value: '1' }] };
      document.dispatchEvent(new CustomEvent('speciesgroup:switched', {
        detail: { groupId: '11', groupMeta: { id: '11', nameNb: 'Pattedyr', defaultPills: [] }, groupLists: appState.groupLists },
      }));
      await Promise.resolve();

      expect(plottedDots.some((d) => d.latlng[0] === 60.54)).toBe(true);
      expect(plottedDots.some((d) => d.latlng[0] === 60.552 && d.fillColor === '#22c55e')).toBe(true);

      // Utan fugl i fleirval (t.d. berre pattedyr ['11']) -> minikartet skjuler grøne og andre sine private
      plottedDots.length = 0;
      checkedGroups = ['11'];
      document.dispatchEvent(new CustomEvent('species-groups:changed', {
        detail: { checkedIds: ['11'], multiSelect: true },
      }));
      await Promise.resolve();

      expect(plottedDots.some((d) => d.latlng[0] === 60.54)).toBe(true);
      expect(plottedDots.some((d) => d.latlng[0] === 60.552)).toBe(false);
      expect(plottedDots.some((d) => d.latlng[0] === 60.545)).toBe(false);

      // Byt tilbake til fugl ('8') -> grøne lokalitetar kjem automatisk attende
      plottedDots.length = 0;
      checkedGroups = ['8', '11'];
      appState.selectedSpeciesGroup = '8';
      appState.selectedSpecies = { taxonId: 4221, taxonName: 'Svarttrost', speciesGroupId: '8' };
      appState.groupLists = { activities: [{ label: 'Stasjonær', value: '23' }] };
      document.dispatchEvent(new CustomEvent('speciesgroup:switched', {
        detail: { groupId: '8', groupMeta: { id: '8', nameNb: 'Fugler', defaultPills: [] }, groupLists: appState.groupLists },
      }));
      await Promise.resolve();

      expect(plottedDots.some((d) => d.latlng[0] === 60.552 && d.fillColor === '#22c55e')).toBe(true);
      expect(plottedDots.some((d) => d.latlng[0] === 60.54)).toBe(true);
    } finally {
      delete window.L;
    }
  });

  it('lukkar menysida (bunnarket og header-menyen) ved pagehide og pageshow frå bfcache', () => {
    const dom = buildReportDom();
    document.body.classList.add('layout-tommel', 'page-report');
    const api = initFeltLayout(
      { observations: [], selectedSpeciesGroup: '8', groupLists: { activities: [] } },
      dom,
      { doCommit: vi.fn() }
    );

    const menuTab = document.querySelector('[data-felt-nav="menu"]');
    const backdrop = document.querySelector('.felt-sheet-backdrop');

    // Opne menysida og simuler navigasjon bort (pagehide)
    api.openMenuSheet({ forceOpen: true });
    expect(backdrop.hidden).toBe(false);
    expect(menuTab.classList.contains('is-active')).toBe(true);

    window.dispatchEvent(new Event('pagehide'));
    expect(backdrop.hidden).toBe(true);
    expect(menuTab.classList.contains('is-active')).toBe(false);

    // Simuler bfcache-retur der menyen framleis er open (pageshow persisted)
    api.openMenuSheet({ forceOpen: true });
    expect(backdrop.hidden).toBe(false);

    const pageShowEv = new Event('pageshow');
    Object.defineProperty(pageShowEv, 'persisted', { value: true });
    window.dispatchEvent(pageShowEv);
    expect(backdrop.hidden).toBe(true);
    expect(menuTab.classList.contains('is-active')).toBe(false);

    const indexHtml = fs.readFileSync(path.join(process.cwd(), 'public/index.html'), 'utf-8');
    const arterHtml = fs.readFileSync(path.join(process.cwd(), 'public/arter.html'), 'utf-8');
    for (const html of [indexHtml, arterHtml]) {
      expect(html).toContain("window.addEventListener('pagehide', lukkHeaderMeny);");
      expect(html).toContain("window.addEventListener('pageshow', lukkHeaderMeny);");
    }
  });

  it('opnar ikkje tommeltastaturet ved bfcache-retur (pageshow) eller lokalitet:valgt med suppressAutoKb', () => {
    const dom = buildReportDom();
    dom.placeInput.value = 'Herdla';
    document.body.classList.add('layout-tommel', 'page-report');
    const api = initFeltLayout(
      { observations: [], selectedSpeciesGroup: '8', groupLists: { activities: [] } },
      dom,
      { doCommit: vi.fn() }
    );

    // lokalitet:valgt frå bfcache-retur skal ikkje opna tommeltastaturet
    document.dispatchEvent(new CustomEvent('lokalitet:valgt', { detail: { suppressAutoKb: true } }));
    expect(document.body.classList.contains('felt-thumb-kb-open')).toBe(false);
    expect(document.body.classList.contains('felt-kb-open')).toBe(false);

    // Om tommeltastaturet likevel var ope før retur frå bfcache, skal det lukkast
    api.openThumbKeyboard();
    expect(document.body.classList.contains('felt-thumb-kb-open')).toBe(true);

    const pageShowEv = new Event('pageshow');
    Object.defineProperty(pageShowEv, 'persisted', { value: true });
    window.dispatchEvent(pageShowEv);
    expect(document.body.classList.contains('felt-thumb-kb-open')).toBe(false);
    expect(document.body.classList.contains('felt-kb-open')).toBe(false);

    const mainJs = fs.readFileSync(path.join(process.cwd(), 'public/js/main.js'), 'utf-8');
    const arterJs = fs.readFileSync(path.join(process.cwd(), 'public/js/arter.js'), 'utf-8');
    expect(mainJs).toContain('varsleLokalitetValgt({ suppressAutoKb: true });');
    expect(arterJs).toContain('varsleLokalitetValgt({ suppressAutoKb: true });');
  });

  it('lukkar menysida før navigasjon når brukaren trykkjer ei lenkje i menyen', () => {
    const dom = buildReportDom();
    document.body.classList.add('layout-tommel', 'page-report');
    const api = initFeltLayout(
      { observations: [], selectedSpeciesGroup: '8', groupLists: { activities: [] } },
      dom,
      { doCommit: vi.fn() }
    );

    const origRaf = globalThis.requestAnimationFrame;
    const rafQueue = [];
    globalThis.requestAnimationFrame = (cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    };

    try {
      const menuTab = document.querySelector('[data-felt-nav="menu"]');
      const backdrop = document.querySelector('.felt-sheet-backdrop');

      api.openMenuSheet({ forceOpen: true });
      const omLink = document.querySelector('#felt-sheet-body a[href="/om.html"]');
      expect(omLink).toBeTruthy();
      expect(backdrop.hidden).toBe(false);

      // Ctrl-klikk skal ikkje lukka menyen eller stoppa standard oppførsel
      const ctrlEv = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ctrlKey: true });
      omLink.dispatchEvent(ctrlEv);
      expect(ctrlEv.defaultPrevented).toBe(false);
      expect(backdrop.hidden).toBe(false);

      // Vanleg klikk skal lukka menyen straks og venta animasjonsrammer før navigasjon
      const clickEv = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
      omLink.dispatchEvent(clickEv);
      expect(clickEv.defaultPrevented).toBe(true);
      expect(backdrop.hidden).toBe(true);
      expect(menuTab.classList.contains('is-active')).toBe(false);
      expect(rafQueue.length).toBeGreaterThanOrEqual(1);
    } finally {
      globalThis.requestAnimationFrame = origRaf;
    }
  });

  it('plasserer sjeldenheitsvarsel og nyttårskryss-varsel flytande nedst i minikartet og skjuler kreditering medan varsel visast', async () => {
    const dom = buildReportDom();
    document.body.classList.add('layout-tommel', 'page-report');

    // Legg inn #rarity-warning i skjemaet slik index.html/arter.html gjer
    const rarityEl = document.createElement('div');
    rarityEl.id = 'rarity-warning';
    rarityEl.className = 'rarity-warning';
    rarityEl.style.display = 'none';
    document.querySelector('.section-observasjon').appendChild(rarityEl);
    dom.rarityWarning = rarityEl;

    initFeltLayout(
      { observations: [], selectedSpecies: null, selectedSpeciesGroup: '8', groupLists: { activities: [] } },
      dom,
      { doCommit: vi.fn() }
    );

    const miniMapCard = document.getElementById('felt-mini-map-card');
    const alertsWrap = document.getElementById('felt-mini-map-alerts');
    expect(alertsWrap).toBeTruthy();
    expect(alertsWrap.parentElement).toBe(miniMapCard);
    expect(rarityEl.parentElement).toBe(alertsWrap);
    expect(miniMapCard.classList.contains('has-floating-alert')).toBe(false);

    // Simuler nyttårskryss-varsel innsett via rarityBox.parentNode.insertBefore (som nyttaar.js gjer)
    const nyttaarEl = document.createElement('div');
    nyttaarEl.id = 'nyttaar-species-alert';
    nyttaarEl.className = 'nyttaar-species-alert';
    nyttaarEl.style.display = 'flex';
    rarityEl.parentNode.insertBefore(nyttaarEl, rarityEl.nextSibling);
    expect(nyttaarEl.parentElement).toBe(alertsWrap);

    await Promise.resolve();
    expect(miniMapCard.classList.contains('has-floating-alert')).toBe(true);

    // Når begge kriteria gir varsel i Nyttårskryss-modus, blir LRSK/NSKF undertrykt visuelt
    // (utan å setja style.display='none', slik at obs.rarityWarning blir bevart)
    document.body.classList.add('nyttaar-mode-active');
    rarityEl.style.display = '';
    await Promise.resolve();
    expect(rarityEl.classList.contains('is-suppressed-by-nyttaar')).toBe(true);
    expect(rarityEl.style.display).toBe('');

    // Når Nyttårskryss-modus blir skrudd av, visast sjeldenheitsvarselet att
    document.body.classList.remove('nyttaar-mode-active');
    nyttaarEl.style.display = 'none';
    document.dispatchEvent(new CustomEvent('kryss:nyttaar-mode-changed', { detail: { active: false } }));
    await Promise.resolve();
    expect(rarityEl.classList.contains('is-suppressed-by-nyttaar')).toBe(false);
    expect(miniMapCard.classList.contains('has-floating-alert')).toBe(true);

    // Skjul sjeldenheitsvarselet òg → has-floating-alert forsvinn
    rarityEl.style.display = 'none';
    await Promise.resolve();
    expect(miniMapCard.classList.contains('has-floating-alert')).toBe(false);
  });

  it('lyftar kontrollknappane i minikartet berre med lik klaring (8 px) over varselboksen og komprimerer ved lite plass (spegla i venstrehandsmodus)', async () => {
    const dom = buildReportDom();
    document.body.classList.add('layout-tommel', 'page-report');

    const rarityEl = document.createElement('div');
    rarityEl.id = 'rarity-warning';
    rarityEl.className = 'rarity-warning';
    rarityEl.style.display = 'none';
    document.querySelector('.section-observasjon').appendChild(rarityEl);
    dom.rarityWarning = rarityEl;

    initFeltLayout(
      { observations: [], selectedSpecies: null, selectedSpeciesGroup: '8', groupLists: { activities: [] } },
      dom,
      { doCommit: vi.fn() }
    );

    const miniMapCard = document.getElementById('felt-mini-map-card');
    const siteMapCard = document.getElementById('felt-location-map-card');
    const controls = document.getElementById('felt-mini-map-controls');
    const alertsWrap = document.getElementById('felt-mini-map-alerts');
    const topRow = controls.querySelector('.felt-mini-map-top-row');

    expect(topRow).toBeTruthy();
    expect(Array.from(topRow.children).map((b) => b.id)).toEqual([
      'felt-mini-map-layer',
      'felt-mini-map-expand',
    ]);

    // Utan varsel: forankra nedst (8 px), ikkje kompakt når det er god plass
    let mockMapH = 300;
    let mockAlertsH = 0;
    Object.defineProperty(miniMapCard, 'clientHeight', { configurable: true, get: () => mockMapH });
    Object.defineProperty(alertsWrap, 'offsetHeight', { configurable: true, get: () => mockAlertsH });
    window.dispatchEvent(new Event('resize'));
    expect(controls.style.getPropertyValue('--felt-mini-map-controls-bottom')).toBe('8px');
    expect(controls.classList.contains('is-compact')).toBe(false);
    expect(siteMapCard.classList.contains('is-controls-compact')).toBe(false);

    // Med 64 px høg varselboks og god høgd (300 px): lyft berre til 8 + 64 + 8 = 80 px (lik klaring over og under boks), ikkje kompakt
    mockAlertsH = 64;
    rarityEl.style.display = 'flex';
    await Promise.resolve();
    expect(controls.style.getPropertyValue('--felt-mini-map-controls-bottom')).toBe('80px');
    expect(controls.classList.contains('is-compact')).toBe(false);

    // Når høgda blir trongare (240 px med 64 px varselboks: 240 - 8 - 80 = 152 < 171) → kompakt, men framleis 80 px frå botn
    mockMapH = 240;
    window.dispatchEvent(new Event('resize'));
    expect(controls.style.getPropertyValue('--felt-mini-map-controls-bottom')).toBe('80px');
    expect(controls.classList.contains('is-compact')).toBe(true);
    expect(siteMapCard.classList.contains('is-controls-compact')).toBe(true);

    // Når varselet forsvinn og høgda er stor nok, fell knappane tilbake til 8 px frå botn og vanleg stabel
    mockAlertsH = 0;
    rarityEl.style.display = 'none';
    await Promise.resolve();
    expect(controls.style.getPropertyValue('--felt-mini-map-controls-bottom')).toBe('8px');
    expect(controls.classList.contains('is-compact')).toBe(false);

    // Låg minikarthøgd (160 px utan varsel) → kompakt
    mockMapH = 160;
    window.dispatchEvent(new Event('resize'));
    expect(controls.classList.contains('is-compact')).toBe(true);

    // Sjekk CSS-reglar: knappane nedst med CSS-variabel, kompakt topprad + spegling i venstrehandsmodus og flytande varsel nedst
    const feltCss = fs.readFileSync(path.resolve(__dirname, '../../public/css/8-felt-layout.css'), 'utf-8');
    expect(feltCss).toMatch(
      /body\.layout-tommel\.page-report\s+\.felt-mini-map-controls\s*\{[^}]*top:\s*auto;[^}]*bottom:\s*var\(--felt-mini-map-controls-bottom,\s*8px\);/s
    );
    expect(feltCss).toMatch(
      /body\.layout-tommel\.page-report\s+\.felt-mini-map-controls\.is-compact\s+\.felt-mini-map-top-row\s*\{[^}]*flex-direction:\s*row;/s
    );
    expect(feltCss).toMatch(
      /body\.layout-tommel\.page-report\[data-hand="left"\]\s+\.felt-mini-map-controls\.is-compact\s+\.felt-mini-map-top-row\s*\{[^}]*flex-direction:\s*row-reverse;/s
    );
    expect(feltCss).toMatch(
      /body\.layout-tommel\.page-report\s+\.felt-mini-map-alerts\s*\{[^}]*position:\s*absolute;[^}]*bottom:\s*8px;/s
    );
  });

  it('fjernar 4-talet frå Send inn og plasserer Publiser på AO nedst i tommelarket med samanklappbar manuell import', () => {
    const indexHtml = fs.readFileSync(path.resolve(__dirname, '../../public/index.html'), 'utf-8');
    const arterHtml = fs.readFileSync(path.resolve(__dirname, '../../public/arter.html'), 'utf-8');
    const feltCss = fs.readFileSync(path.resolve(__dirname, '../../public/css/8-felt-layout.css'), 'utf-8');

    for (const html of [indexHtml, arterHtml]) {
      expect(html).not.toContain('④ Send inn');
      expect(html).toContain('<legend data-i18n="index.send_legend">Send inn</legend>');
      expect(html).toContain('class="send-primary-group"');
      expect(html).toContain('class="send-secondary-group"');
      expect(html).toContain('class="send-manual-import"');
      expect(html).toContain('id="copy-open-btn"');
      expect(html).toContain('id="copy-ao3-btn"');
      expect(html).toContain('id="ao-direct-btn"');
      expect(html).toContain('id="ao-login-cta"');
    }

    expect(feltCss).toMatch(/\.felt-sheet\s+\.section-handlinger\s+\.send-secondary-group\s*\{[^}]*order:\s*1;/s);
    expect(feltCss).toMatch(/\.felt-sheet\s+\.section-handlinger\s+\.send-primary-group\s*\{[^}]*order:\s*2;/s);
    expect(feltCss).toMatch(/\.felt-sheet\s+\.section-handlinger\s+#ao-direct-btn\s*\{[^}]*order:\s*3;/s);
  });
});


