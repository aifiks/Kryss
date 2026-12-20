import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../public/js/rarity.js', () => ({ checkRarity: vi.fn() }));
import fs from 'node:fs';
import path from 'node:path';
import {
  updateSectionStates,
  bindLockedSpeciesSearchPrompt,
  showPickLocationFirstDialog,
  savePendingSpeciesDraft,
  consumePendingSpeciesDraft,
  applyPendingSpeciesDraft,
} from '../../public/js/form-state.js';
import { setMultiSelectEnabled, toggleCheckedSpeciesGroup } from '../../public/js/species-group-prefs.js';

function skjema() {
  document.body.innerHTML = `<fieldset><input id="search"><input id="count" value="1">
    <select id="age"><option>Adult</option></select><select id="gender"><option>Hann</option></select>
    <p id="registration-locked-hint"></p><p id="registration-shortcut-hint"></p>
    <div id="pills"><button class="activity-pill">Stasjonær</button></div>
    <div id="activity-row"><select id="activity"><option>Stasjonær</option></select><button id="submit"></button></div>
    </fieldset><input id="place" value="Herdla">`;
  const el = id => document.getElementById(id);
  return {
    placeInput: el('place'), input: el('search'), countInput: el('count'),
    ageSelect: el('age'), genderSelect: el('gender'), activitySelect: el('activity'),
    activitySubmitBtn: el('submit'), activityPillsEl: el('pills'),
    sectionObservasjon: document.querySelector('fieldset'), sectionAktivitet: el('activity-row'),
  };
}

beforeEach(() => {
  // Samme nettleserlagring brukes av veiledning og sist brukte aktivitet.
  vi.stubGlobal('localStorage', window.localStorage);
  localStorage.clear();
});

describe('progressiv registrering', () => {
  it('beholder alder og kjønn synlige, men sperrer dem og aktivitetsfeltet frem til artsvalg', () => {
    const dom = skjema();
    const state = { observations: [], selectedSpecies: null };
    updateSectionStates(state, dom);
    expect(dom.ageSelect.disabled).toBe(true);
    expect(dom.genderSelect.disabled).toBe(true);
    expect(dom.activitySelect.disabled).toBe(true);
    expect(document.getElementById('registration-locked-hint').hidden).toBe(false);

    state.selectedSpecies = { taxonName: 'Tjeld' };
    updateSectionStates(state, dom);
    expect(dom.ageSelect.disabled).toBe(false);
    expect(dom.genderSelect.disabled).toBe(false);
    expect(dom.activitySelect.disabled).toBe(false);
    expect(document.getElementById('registration-locked-hint').hidden).toBe(true);

    dom.countInput.value = '0';
    updateSectionStates(state, dom);
    expect(dom.activitySelect.disabled).toBe(true);
    state.selectedSpecies = null;
    updateSectionStates(state, dom);
    expect(dom.ageSelect.disabled).toBe(true);
  });

  it('låser aldri unitSelect eller discoveryMethodSelect før art eller lokalitet er valgt', () => {
    const dom = skjema();
    dom.unitSelect = document.createElement('select');
    dom.unitSelect.innerHTML = '<option value="">Ikkje oppgjeve</option><option value="Individer" selected>Individ</option><option value="Bol/hi">Bol/hi</option>';
    dom.discoveryMethodSelect = document.createElement('select');
    dom.discoveryMethodSelect.innerHTML = '<option value="">Ikkje oppgjeve</option><option value="Observasjon" selected>Observasjon</option><option value="Viltkamera">Viltkamera</option>';

    const state = { observations: [], selectedSpecies: null };
    dom.placeInput.value = '';
    updateSectionStates(state, dom);
    expect(dom.unitSelect.disabled).toBe(false);
    expect(dom.discoveryMethodSelect.disabled).toBe(false);
    expect(dom.unitSelect.value).toBe('Individer');
    expect(dom.discoveryMethodSelect.value).toBe('Observasjon');

    dom.placeInput.value = 'Skogteigen';
    updateSectionStates(state, dom);
    expect(dom.unitSelect.disabled).toBe(false);
    expect(dom.discoveryMethodSelect.disabled).toBe(false);
  });

  it('tillèt artssøk og utfylling av tal/alder/kjønn/aktivitet før lokalitet er vald, og held arten ved avval av grøn lokalitet', () => {
    const dom = skjema();
    const state = {
      observations: [],
      selectedSpecies: null,
    };
    dom.placeInput.value = '';
    updateSectionStates(state, dom);
    expect(dom.input.disabled).toBe(false);
    expect(dom.sectionObservasjon.classList.contains('dimmed')).toBe(false);
    expect(dom.sectionObservasjon.dataset.registrationState).toBe('species');
    expect(dom.ageSelect.disabled).toBe(true);
    expect(dom.genderSelect.disabled).toBe(true);
    expect(dom.activitySelect.disabled).toBe(true);

    state.selectedSpecies = { taxonName: 'Havpadde', speciesGroupId: '14' };
    state._preserveSpeciesWithoutLocation = true;
    dom.input.value = 'Havpadde';
    updateSectionStates(state, dom);
    expect(state.selectedSpecies).not.toBeNull();
    expect(dom.input.value).toBe('Havpadde');
    expect(dom.input.disabled).toBe(false);
    expect(dom.sectionObservasjon.dataset.registrationState).toBe('location');
    expect(dom.countInput.disabled).toBe(false);
    expect(dom.ageSelect.disabled).toBe(false);
    expect(dom.genderSelect.disabled).toBe(false);
    expect(dom.activitySelect.disabled).toBe(false);
    expect(dom.activitySubmitBtn.disabled).toBe(false);

    dom.placeInput.value = 'Min brygge';
    updateSectionStates(state, dom);
    expect(state._preserveSpeciesWithoutLocation).toBeUndefined();
    expect(dom.input.disabled).toBe(false);
    expect(dom.sectionObservasjon.dataset.registrationState).toBe('ready');
    expect(dom.activitySelect.disabled).toBe(false);
  });

  it('opnar ikkje varselvindauge ved trykk i søkjefeltet før lokalitet er vald, men viser varsel når showPickLocationFirstDialog blir kalla', () => {
    document.body.innerHTML = `
      <input id="place" value="" />
      <fieldset class="section-observasjon">
        <div id="art-antall-row">
          <div class="input-wrap">
            <input id="search" type="text" />
          </div>
          <div><input id="count" value="1" /></div>
        </div>
        <select id="age"><option>Adult</option></select>
        <select id="gender"><option>Hann</option></select>
        <select id="activity"><option>Stasjonær</option></select>
        <button id="submit"></button>
      </fieldset>
    `;
    const el = (id) => document.getElementById(id);
    const dom = {
      placeInput: el('place'),
      input: el('search'),
      countInput: el('count'),
      ageSelect: el('age'),
      genderSelect: el('gender'),
      activitySelect: el('activity'),
      activitySubmitBtn: el('submit'),
      sectionObservasjon: document.querySelector('.section-observasjon'),
    };
    const state = { observations: [], selectedSpecies: null };
    updateSectionStates(state, dom);
    bindLockedSpeciesSearchPrompt(dom);

    expect(dom.input.disabled).toBe(false);
    const wrap = dom.input.closest('.input-wrap');
    wrap.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(document.getElementById('pick-location-first-modal')).toBeNull();

    showPickLocationFirstDialog();
    const modal = document.getElementById('pick-location-first-modal');
    expect(modal).not.toBeNull();
    expect(modal.textContent).toContain('Vel lokalitet fyrst');
    expect(modal.textContent).toContain('Du må velja lokalitet fyrst, før du lagrar observasjonen.');

    // Bakgrunnsklikk lukkar ikkje — må trykkja OK
    modal.click();
    expect(document.getElementById('pick-location-first-modal')).not.toBeNull();

    document.getElementById('pick-location-first-modal-ok-btn').click();
    expect(document.getElementById('pick-location-first-modal')).toBeNull();
  });

  it('tek vare på artsutkast og feltdetaljar over navigering til kartet', () => {
    sessionStorage.clear();
    const dom = skjema();
    dom.ageSelect.innerHTML = '<option value="">Vel</option><option value="1K">1K</option>';
    dom.genderSelect.innerHTML = '<option value="">Vel</option><option value="Hann">Hann</option>';
    dom.activitySelect.innerHTML = '<option value="23" data-canonical-label="Stasjonær">Stasjonær</option><option value="52" data-canonical-label="Sang/spill">Sang/spill</option>';
    dom.placeInput.value = '';

    const stateBefore = {
      selectedSpeciesGroup: '8',
      selectedSpecies: { taxonId: 4221, taxonName: 'Svarttrost', nynorsk: 'svarttrast', speciesGroupId: '8' },
    };
    dom.input.value = 'svarttrast';
    dom.countInput.value = '3';
    dom.ageSelect.value = '1K';
    dom.genderSelect.value = 'Hann';
    dom.activitySelect.value = '52';

    savePendingSpeciesDraft(stateBefore, dom);
    const draft = consumePendingSpeciesDraft();
    expect(draft).not.toBeNull();
    expect(consumePendingSpeciesDraft()).toBeNull();

    const freshDom = skjema();
    freshDom.ageSelect.innerHTML = '<option value="">Vel</option><option value="1K">1K</option>';
    freshDom.genderSelect.innerHTML = '<option value="">Vel</option><option value="Hann">Hann</option>';
    freshDom.activitySelect.innerHTML = '<option value="23" data-canonical-label="Stasjonær">Stasjonær</option><option value="52" data-canonical-label="Sang/spill">Sang/spill</option>';
    freshDom.placeInput.value = 'Herdla';
    const stateAfter = { observations: [], selectedSpecies: null, selectedSpeciesGroup: '8' };

    expect(applyPendingSpeciesDraft(draft, stateAfter, freshDom)).toBe(true);
    expect(stateAfter.selectedSpecies?.taxonId).toBe(4221);
    expect(freshDom.input.value).toBe('svarttrast');
    expect(freshDom.countInput.value).toBe('3');
    expect(freshDom.ageSelect.value).toBe('1K');
    expect(freshDom.genderSelect.value).toBe('Hann');
    expect(freshDom.activitySelect.value).toBe('52');
  });

  it('viser OK-vindauge i både main.js og arter.js når grøn lokalitet blir valt bort ved byte til annan artsgruppe enn fugl', () => {
    const root = path.resolve(__dirname, '../..');
    const mainJs = fs.readFileSync(path.join(root, 'public/js/main.js'), 'utf-8');
    const arterJs = fs.readFileSync(path.join(root, 'public/js/arter.js'), 'utf-8');
    const feltJs = fs.readFileSync(path.join(root, 'public/js/felt-layout.js'), 'utf-8');

    expect(mainJs).toContain("id: 'public-site-deselected-modal'");
    expect(mainJs).toContain("t('species_group.public_site_deselected_title')");
    expect(mainJs).toContain("t('species_group.public_site_deselected'");
    expect(arterJs).toContain("id: 'public-site-deselected-modal'");
    expect(arterJs).toContain("t('species_group.public_site_deselected_title')");
    expect(arterJs).toContain("t('species_group.public_site_deselected'");
    expect(feltJs).toContain('if (dom.input?.disabled) return;');
  });

  it('viser "Skriv inn namn på art" i søkjefeltet når meir enn 1 artsgruppe er vald, og tilbake til gruppe-placeholder ved éi gruppe', () => {
    const dom = skjema();
    const groups = [
      { id: '8', nameNb: 'Fugler', nameNn: 'Fuglar', enabled: true },
      { id: '9', nameNb: 'Amfibier og reptiler', nameNn: 'Amfibium og reptil', enabled: true },
      { id: '11', nameNb: 'Pattedyr', nameNn: 'Pattedyr', enabled: true },
    ];
    const state = {
      observations: [],
      selectedSpecies: null,
      selectedSpeciesGroup: '11',
      enabledSpeciesGroups: groups,
      searchPlaceholder: 'Skriv namn på pattedyr …',
    };

    // Éi artsgruppe vald -> syner gruppespesifikk placeholder
    updateSectionStates(state, dom);
    expect(dom.input.placeholder).toBe('Skriv namn på pattedyr …');

    // Slå på fleirval med 2 grupper (11 + 9) -> syner berre "Skriv inn namn på art"
    setMultiSelectEnabled(true, groups, '11');
    toggleCheckedSpeciesGroup('9', groups, '11');
    updateSectionStates(state, dom);
    expect(dom.input.placeholder).toBe('Skriv inn namn på art');

    // Same om aktiv gruppe er amfibium og reptil ('9') med 2 grupper valde
    state.selectedSpeciesGroup = '9';
    state.searchPlaceholder = 'Skriv namn på amfibium og reptil …';
    updateSectionStates(state, dom);
    expect(dom.input.placeholder).toBe('Skriv inn namn på art');

    // Vel bort éi gruppe slik at berre 1 står att -> syner gruppe-placeholder igjen
    toggleCheckedSpeciesGroup('11', groups, '9');
    updateSectionStates(state, dom);
    expect(dom.input.placeholder).toBe('Skriv namn på amfibium og reptil …');
  });
});
