import { describe, it, expect, beforeEach, vi } from 'vitest';

const store = {};
vi.stubGlobal('localStorage', {
  getItem: vi.fn((key) => store[key] ?? null),
  setItem: vi.fn((key, value) => { store[key] = String(value); }),
  removeItem: vi.fn((key) => { delete store[key]; }),
});

vi.mock('../../public/js/species_offline.js?v=v1.75.5', () => ({
  searchOfflineSpecies: vi.fn(async (term) => [
    { taxonId: 123, taxonName: term, nynorsk: term === 'Kjøttmeis' ? 'kjøtmeis' : term, scientificName: 'Parus major' },
  ]),
}));

const chooseItemMock = vi.fn((idx, state, dom) => {
  state.selectedSpecies = state.currentResults[idx];
  dom.activitySubmitBtn.disabled = false;
});
vi.mock('../../public/js/species-search.js?v=v1.75.5', () => ({
  chooseItem: chooseItemMock,
}));

const { saveActivityPills } = await import('../../public/js/storage.js');
const { initFeltLayout } = await import('../../public/js/felt-layout.js');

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
              <input id="count-estimated" type="checkbox" />
              <input id="count-unknown" type="checkbox" />
              <input id="include-subtaxa" type="checkbox" />
              <select id="age"><option value="">Ikkje oppgjeve</option><option value="Adult">Adult</option></select>
              <select id="gender"><option value="">Ikkje oppgjeve</option><option value="Hann">Hann</option></select>
              <select id="activity" disabled>
                <option value="23" data-canonical-label="Stasjonær">Stasjonær</option>
                <option value="24" data-canonical-label="Rastende">Rastande</option>
                <option value="25" data-canonical-label="Overflygende">Overflygande</option>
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

  it('oppdaterer ekte #count via hurtigknapper, +1/−1 og ca.-knapp', () => {
    document.body.classList.add('layout-tommel', 'page-report');
    const dom = buildReportDom();
    const state = { observations: [], selectedSpecies: { taxonName: 'Gråmåke', nynorsk: 'gråmåse' } };
    const inputListener = vi.fn();
    const estListener = vi.fn();
    dom.countInput.addEventListener('input', inputListener);
    dom.countEstimatedCheckbox.addEventListener('change', estListener);

    initFeltLayout(state, dom, {});

    document.querySelector('[data-felt-count="5"]').click();
    expect(dom.countInput.value).toBe('5');
    expect(document.getElementById('felt-count-val').textContent).toBe('5');
    expect(inputListener).toHaveBeenCalledTimes(1);

    document.querySelector('[data-felt-delta="1"]').click();
    expect(dom.countInput.value).toBe('6');

    document.querySelector('[data-felt-delta="-1"]').click();
    expect(dom.countInput.value).toBe('5');

    // ca.-knapp skal alltid være tilgjengelig i tommelsonen og koble til #count-estimated
    const caBtn = document.getElementById('felt-btn-ca');
    caBtn.click();
    expect(dom.countEstimatedCheckbox.checked).toBe(true);
    expect(estListener).toHaveBeenCalledTimes(1);
    expect(caBtn.classList.contains('is-active')).toBe(true);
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

  it('registrerer funnet direkte ved trykk på aktivitetspill og bruker kompakt rutenett for korte forkortelser', () => {
    document.body.classList.add('layout-tommel', 'page-report');
    saveActivityPills(
      [
        { value: '23', label: 'Stasjonær', short: 'S' },
        { value: '24', label: 'Rastende', short: 'R' },
        { value: '25', label: 'Overflygende', short: 'O' },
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

    const grid = document.getElementById('felt-activity-grid');
    expect(grid.classList.contains('is-compact-pills')).toBe(true);
    const pills = grid.querySelectorAll('.felt-act-btn');
    expect(pills.length).toBe(3);
    expect(Array.from(pills).map((b) => b.textContent)).toEqual(['S', 'R', 'O']);

    // Trykk på «R» (Rastende, value 24) skal aktivere #activity, velge riktig verdi og kalle doCommit
    pills[1].click();
    expect(dom.activitySelect.disabled).toBe(false);
    expect(dom.activitySelect.value).toBe('24');
    expect(doCommit).toHaveBeenCalledTimes(1);
  });

  it('flytter ekte Lokalitet, Lista di (uten lokalitetslinje) og Send inn i bunn-ark og setter dem trygt tilbake', () => {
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
    const sheetBody = document.getElementById('felt-sheet-body');
    const sheetEl = document.querySelector('.felt-sheet');

    // Åpne lokalitets-ark
    document.querySelector('[data-felt-nav="site"]').click();
    expect(document.getElementById('felt-sheet-backdrop').hidden).toBe(false);
    expect(locSection.parentElement).toBe(sheetBody);
    expect(expandLocation).toHaveBeenCalledTimes(1);

    // Bytt til Lista-ark — lokalitet tilbake, bare ekte .section-liste (ikke #loc-pinned) inn i høyt ark
    document.querySelector('[data-felt-nav="list"]').click();
    expect(locSection.parentElement).toBe(origLocParent);
    expect(listSection.parentElement).toBe(sheetBody);
    expect(locPinned.parentElement).not.toBe(sheetBody);
    expect(sheetEl.classList.contains('is-tall')).toBe(true);

    // Bytt til Send-ark — Lista di tilbake til opprinnelig forelder
    document.querySelector('[data-felt-nav="send"]').click();
    expect(listSection.parentElement).toBe(origListParent);
    expect(sendSection.parentElement).toBe(sheetBody);
    expect(sheetEl.classList.contains('is-tall')).toBe(false);

    // Lukk arket — Send-seksjonen skal tilbake til opprinnelig forelder
    document.getElementById('felt-sheet-close').click();
    expect(document.getElementById('felt-sheet-backdrop').hidden).toBe(true);
    expect(sendSection.parentElement).toBe(origSendParent);
  });

  it('skjuler tastatur-tilstand ryddig ved trykk på skjul-tastatur-knappen', () => {
    document.body.classList.add('layout-tommel', 'page-report', 'felt-kb-open');
    const dom = buildReportDom();
    initFeltLayout({ observations: [], selectedSpecies: null }, dom, {});

    const blurSpy = vi.spyOn(dom.input, 'blur');
    document.getElementById('felt-kb-hide-btn').click();
    expect(blurSpy).toHaveBeenCalledTimes(1);
    expect(document.body.classList.contains('felt-kb-open')).toBe(false);
  });
});
