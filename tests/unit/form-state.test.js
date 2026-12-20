import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../public/js/rarity.js', () => ({ checkRarity: vi.fn() }));
import fs from 'node:fs';
import path from 'node:path';
import { updateSectionStates, bindLockedSpeciesSearchPrompt } from '../../public/js/form-state.js';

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

  it('viser OK-vindauge når ingen lokalitet er vald og brukaren trykkjer i søkjefeltet for art', () => {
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

    expect(dom.input.disabled).toBe(true);
    const wrap = dom.input.closest('.input-wrap');
    wrap.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

    const modal = document.getElementById('pick-location-first-modal');
    expect(modal).not.toBeNull();
    expect(modal.textContent).toContain('Vel lokalitet fyrst');
    expect(modal.textContent).toContain('Du må velja lokalitet fyrst, før du søkjer etter art.');

    // Bakgrunnsklikk lukkar ikkje — må trykkja OK
    modal.click();
    expect(document.getElementById('pick-location-first-modal')).not.toBeNull();

    document.getElementById('pick-location-first-modal-ok-btn').click();
    expect(document.getElementById('pick-location-first-modal')).toBeNull();

    // Når lokalitet ER vald, skal trykk på feltet ikkje opna varselvindauge
    dom.placeInput.value = 'Herdla';
    updateSectionStates(state, dom);
    wrap.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(document.getElementById('pick-location-first-modal')).toBeNull();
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
});
