import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../public/js/rarity.js', () => ({ checkRarity: vi.fn() }));
import { updateSectionStates } from '../../public/js/form-state.js';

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

  it('beheld vald art når grøn lokalitet blir avvald til fordel for ny privat lokalitet', () => {
    const dom = skjema();
    const state = {
      observations: [],
      selectedSpecies: { taxonName: 'Havpadde', speciesGroupId: '14' },
      _preserveSpeciesWithoutLocation: true,
    };
    dom.placeInput.value = '';
    dom.input.value = 'Havpadde';
    updateSectionStates(state, dom);
    expect(state.selectedSpecies).not.toBeNull();
    expect(dom.input.value).toBe('Havpadde');
    expect(dom.input.disabled).toBe(true);
    expect(dom.activitySelect.disabled).toBe(true);

    dom.placeInput.value = 'Min brygge';
    updateSectionStates(state, dom);
    expect(state._preserveSpeciesWithoutLocation).toBeUndefined();
    expect(dom.input.disabled).toBe(false);
    expect(dom.activitySelect.disabled).toBe(false);
  });
});
