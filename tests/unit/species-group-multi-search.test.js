import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeEach, vi } from 'vitest';

const localStore = {};
vi.stubGlobal('localStorage', {
  getItem: vi.fn((key) => (key in localStore ? localStore[key] : null)),
  setItem: vi.fn((key, value) => {
    localStore[key] = String(value);
  }),
  removeItem: vi.fn((key) => {
    delete localStore[key];
  }),
  clear: vi.fn(() => {
    for (const k of Object.keys(localStore)) delete localStore[k];
  }),
});

const publicDir = path.resolve(__dirname, '../../public');
const indexJson = JSON.parse(fs.readFileSync(path.join(publicDir, 'data/artsgrupper/index.json'), 'utf-8'));
const activitiesJson = JSON.parse(fs.readFileSync(path.join(publicDir, 'data/activities.json'), 'utf-8'));
const fuglJson = JSON.parse(fs.readFileSync(path.join(publicDir, 'data/norske_arter.json'), 'utf-8'));
const amfJson = JSON.parse(fs.readFileSync(path.join(publicDir, 'data/artsgrupper/arter_9.json'), 'utf-8'));
const plantJson = JSON.parse(fs.readFileSync(path.join(publicDir, 'data/artsgrupper/arter_1.json'), 'utf-8'));

vi.stubGlobal(
  'fetch',
  vi.fn(async (url) => {
    const u = String(url);
    const okJson = (data) => ({
      ok: true,
      status: 200,
      json: async () => data,
    });
    if (u.includes('/data/artsgrupper/index.json')) return okJson(indexJson);
    if (u.includes('/data/activities.json')) return okJson(activitiesJson);
    const grpMatch = u.match(/\/data\/artsgrupper\/gruppe_(\d+)\.json/);
    if (grpMatch) {
      const grpPath = path.join(publicDir, `data/artsgrupper/gruppe_${grpMatch[1]}.json`);
      if (fs.existsSync(grpPath)) {
        return okJson(JSON.parse(fs.readFileSync(grpPath, 'utf-8')));
      }
    }
    if (u.includes('/data/norske_arter.json')) return okJson(fuglJson);
    if (u.includes('/data/artsgrupper/arter_9.json')) return okJson(amfJson);
    if (u.includes('/data/artsgrupper/arter_1.json')) return okJson(plantJson);
    return { ok: false, status: 404, json: async () => ({}) };
  })
);

vi.mock('../../public/js/celebrate.js', () => ({ celebrateRareFind: vi.fn() }));

import {
  getVisibleSpeciesGroupIds,
  getCheckedSpeciesGroupIds,
  getActiveSearchGroupIds,
  setSpeciesGroupVisibility,
  setMultiSelectEnabled,
  toggleCheckedSpeciesGroup,
} from '../../public/js/species-group-prefs.js';
import { sokArter, chooseItem } from '../../public/js/species-search.js';
import { commitObservation } from '../../public/js/observation-commit.js';
import { preloadSpeciesGroupLists } from '../../public/js/api.js';
import { byttAktivArtsgruppe, normaliserArtsgruppeLister } from '../../public/js/gruppe-skjema.js';
import { updateSectionStates } from '../../public/js/form-state.js';

const testGroups = [
  { id: '8', nameNb: 'Fugler', nameNn: 'Fuglar', icon: '🦉', enabled: true },
  { id: '9', nameNb: 'Amfibier og reptiler', nameNn: 'Amfibium og reptil', icon: '🐸', enabled: true },
  { id: '1', nameNb: 'Karplanter', nameNn: 'Karplantar', icon: '🌿', enabled: true },
];

describe('species-group-prefs – lagring og konsistens', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('returnerer berre aktiv gruppe når fleirval er AV, og alle avhuka synlege når fleirval er PÅ', () => {
    expect(getActiveSearchGroupIds('8', testGroups)).toEqual(['8']);

    setMultiSelectEnabled(true, testGroups, '8');
    toggleCheckedSpeciesGroup('9', testGroups, '8');
    toggleCheckedSpeciesGroup('1', testGroups, '8');
    expect(getActiveSearchGroupIds('8', testGroups)).toEqual(['8', '9', '1']);

    setMultiSelectEnabled(false, testGroups, '8');
    expect(getActiveSearchGroupIds('8', testGroups)).toEqual(['8']);
  });

  it('sikrar at minst éi gruppe alltid er synleg og minst éi synleg gruppe alltid er avhuka', () => {
    setMultiSelectEnabled(true, testGroups, '8');
    // Kan ikkje fjerna den siste haka
    const blocked = toggleCheckedSpeciesGroup('8', testGroups, '8');
    expect(blocked.changed).toBe(false);
    expect(getCheckedSpeciesGroupIds(testGroups, '8')).toEqual(['8']);

    // Skjul to grupper, forsøk å skjula den siste
    setSpeciesGroupVisibility('9', false, testGroups, '8');
    setSpeciesGroupVisibility('1', false, testGroups, '8');
    const lastHide = setSpeciesGroupVisibility('8', false, testGroups, '8');
    expect(lastHide.changed).toBe(false);
    expect(getVisibleSpeciesGroupIds(testGroups)).toEqual(['8']);
  });
});

describe('sokArter – fleirval på tvers av artsgrupper', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('søkjer i alle avhuka artsgrupper samtidig slik at «nord» gir nordlandsstorr, nordpadde og nordgulstrupe', async () => {
    const { results } = await sokArter('nord', {
      speciesGroups: ['8', '9', '1'],
      userLanguage: 'nn',
    });

    const names = results.map((x) => (x.nameNno || x.nynorsk || x.taxonName || '').toLowerCase());
    expect(names).toContain('nordlandsstorr');
    expect(names).toContain('nordpadde');
    expect(names).toContain('nordgulstrupe');

    const nordlandsstorr = results.find((x) => (x.nameNno || x.nynorsk || '').toLowerCase() === 'nordlandsstorr');
    const nordpadde = results.find((x) => (x.nameNno || x.nynorsk || x.taxonName || '').toLowerCase() === 'nordpadde');
    const nordgulstrupe = results.find((x) => (x.nameNno || x.nynorsk || x.taxonName || '').toLowerCase() === 'nordgulstrupe');

    expect(String(nordlandsstorr.speciesGroupId)).toBe('1');
    expect(String(nordpadde.speciesGroupId)).toBe('9');
    expect(String(nordgulstrupe.speciesGroupId)).toBe('8');
    expect(nordlandsstorr._groupIcon).toBeTruthy();
    expect(nordpadde._groupIcon).toBeTruthy();
    expect(nordgulstrupe._groupIcon).toBeTruthy();
  });

  it('held søket avgrensa til éi artsgruppe i einkeltval-modus', async () => {
    const { results } = await sokArter('nord', {
      speciesGroup: '8',
      userLanguage: 'nn',
    });

    const names = results.map((x) => (x.nameNno || x.nynorsk || x.taxonName || '').toLowerCase());
    expect(names).toContain('nordgulstrupe');
    expect(names).not.toContain('nordpadde');
    expect(names).not.toContain('nordlandsstorr');
  });

  it('tek vare på artsgruppe-ID-en til den valde arten ved registrering frå fleirvalssøk', () => {
    document.body.innerHTML = '';
    const mkInput = (value = '') => {
      const el = document.createElement('input');
      el.value = value;
      return el;
    };
    const mkCheckbox = () => {
      const el = document.createElement('input');
      el.type = 'checkbox';
      return el;
    };
    const mkSelect = (val = '') => {
      const el = document.createElement('select');
      const opt = document.createElement('option');
      opt.value = val;
      opt.text = val;
      el.appendChild(opt);
      return el;
    };

    const state = {
      observations: [],
      selectedSpeciesGroup: 8,
      selectedSpecies: {
        taxonName: 'nordpadde',
        scientificName: 'Bufo bufo',
        taxonId: 100999,
        speciesGroupId: '9',
      },
      currentPlaceName: 'Herdla',
      currentPlaceId: 123,
      currentPosition: null,
      etterregVisitKey: null,
      currentResults: [],
      activeIndex: -1,
    };

    const dom = {
      placeInput: mkInput('Herdla'),
      input: mkInput('nordpadde'),
      countInput: mkInput('1'),
      activitySelect: mkSelect('Stasjonær'),
      activitySubmitBtn: document.createElement('button'),
      ageSelect: mkSelect(''),
      genderSelect: mkSelect(''),
      countEstimatedCheckbox: mkCheckbox(),
      countUnknownCheckbox: mkCheckbox(),
      extraUncertain: mkCheckbox(),
      extraNotSpontaneous: mkCheckbox(),
      extraInteresting: mkCheckbox(),
      extraNotRefound: mkCheckbox(),
      extraNotFound: mkCheckbox(),
      extraSecondhand: mkCheckbox(),
      extraPrivateComment: document.createElement('textarea'),
      extraComment: document.createElement('textarea'),
      extraHideUntil: mkInput(''),
      extraPhotoValue: mkInput(''),
      rarityWarning: document.createElement('div'),
      rarityWarningHeader: document.createElement('div'),
      rarityWarningBody: document.createElement('div'),
    };

    const callbacks = {
      doRenderObservations: vi.fn(),
      saveState: vi.fn(),
      renderResults: vi.fn(),
      updateSectionStates: vi.fn(),
    };

    commitObservation(state, dom, callbacks);
    expect(state.observations.length).toBe(1);
    expect(state.observations[0].speciesGroupId).toBe(9);
  });

  it('byter aktiv artsgruppe og oppdaterer aktivitetskategoriar når brukaren vel art frå anna gruppe i fleirvalsøk', async () => {
    document.body.innerHTML = '';
    const mkInput = (value = '') => {
      const el = document.createElement('input');
      el.value = value;
      return el;
    };
    const mkSelect = () => document.createElement('select');
    const mkDiv = () => document.createElement('div');
    const mkCheckbox = () => {
      const el = document.createElement('input');
      el.type = 'checkbox';
      return el;
    };

    const ageWrap = mkDiv();
    const genderWrap = mkDiv();
    const ageGenderRow = mkDiv();
    const unitWrap = mkDiv();
    const discoveryMethodWrap = mkDiv();
    const extraGroupFieldsRow = mkDiv();
    const sectionObservasjon = document.createElement('section');
    const sectionAktivitet = document.createElement('div');

    const dom = {
      placeInput: mkInput('Bergen sentrum'),
      input: mkInput(''),
      resultsEl: mkDiv(),
      resultCount: mkDiv(),
      countInput: mkInput('1'),
      countEstimatedCheckbox: mkCheckbox(),
      countUnknownCheckbox: mkCheckbox(),
      activitySelect: mkSelect(),
      activitySubmitBtn: document.createElement('button'),
      activityPillsEl: mkDiv(),
      ageSelect: mkSelect(),
      genderSelect: mkSelect(),
      unitSelect: mkSelect(),
      discoveryMethodSelect: mkSelect(),
      genderPairHint: mkDiv(),
      ageWrap,
      genderWrap,
      ageGenderRow,
      unitWrap,
      discoveryMethodWrap,
      extraGroupFieldsRow,
      sectionObservasjon,
      sectionAktivitet,
      rarityWarning: mkDiv(),
      rarityWarningHeader: mkDiv(),
      rarityWarningBody: mkDiv(),
    };

    const state = {
      selectedSpeciesGroup: '8',
      enabledSpeciesGroups: indexJson.groups.filter((g) => g.enabled),
      groupMeta: indexJson.groups.find((g) => String(g.id) === '8'),
      groupLists: normaliserArtsgruppeLister('8', { activities: activitiesJson }),
      observations: [],
      currentResults: [],
      activeIndex: -1,
      selectedSpecies: null,
      currentPlaceName: 'Bergen sentrum',
      currentPlaceId: 500,
    };

    // Set gamal fugle-lastActivity for å stadfesta at den ikkje smittar over på fisk
    localStorage.setItem('lastActivity', 'Overflygende');
    localStorage.setItem('lastActivity_8', 'Overflygende');

    await preloadSpeciesGroupLists(['8', '14', '4']);

    const activeChangedEvents = [];
    const switchedEvents = [];
    document.addEventListener('speciesgroup:active-changed', (e) => activeChangedEvents.push(e.detail));
    document.addEventListener('speciesgroup:switched', (e) => switchedEvents.push(e.detail));

    const commitSpy = vi.fn();
    const callbacks = {
      updateSectionStates: () => updateSectionStates(state, dom),
      onSpeciesGroupSwitch: (newGroupId) =>
        byttAktivArtsgruppe(newGroupId, state, dom, {
          commitFn: commitSpy,
          updateSectionStates: () => updateSectionStates(state, dom),
        }),
    };

    // 1. Vel fisk (t.d. paddetorsk / havpadde, group 14) frå søket
    const fishItem = {
      taxonId: 91234,
      taxonName: 'paddetorsk',
      scientificName: 'Raniceps raninus',
      speciesGroupId: '14',
    };
    state.currentResults = [fishItem];
    state.activeIndex = 0;
    chooseItem(0, state, dom, callbacks);

    expect(state.selectedSpeciesGroup).toBe('14');
    const fishActs = Array.from(dom.activitySelect.options).map((o) => o.dataset?.canonicalLabel || o.textContent);
    expect(fishActs).toContain('Gyting');
    expect(fishActs).not.toContain('Overflygende');
    expect(dom.unitSelect.options.length).toBeGreaterThan(1);
    expect(dom.discoveryMethodSelect.options.length).toBeGreaterThan(1);
    expect(extraGroupFieldsRow.style.display).toBe('flex');
    expect(dom.activitySelect.selectedIndex).toBe(0); // Fugl sin lastActivity skal ikkje smitta

    // 2. Vel sopp (t.d. spiss fleinsopp, group 4) -> ingen aktivitetar, skjul alder/kjønn
    const mushroomItem = {
      taxonId: 40001,
      taxonName: 'spiss fleinsopp',
      scientificName: 'Psilocybe semilanceata',
      speciesGroupId: '4',
    };
    state.currentResults = [mushroomItem];
    state.activeIndex = 0;
    chooseItem(0, state, dom, callbacks);

    expect(state.selectedSpeciesGroup).toBe('4');
    expect(dom.activitySelect.options.length).toBe(1);
    expect(dom.activityPillsEl.querySelectorAll('.activity-pill').length).toBe(0);
    expect(genderWrap.style.display).toBe('none');
    expect(ageWrap.style.display).toBe('');
    expect(extraGroupFieldsRow.style.display).toBe('flex');

    // 3. Vel fugl (t.d. kjøttmeis, group 8) -> tilbake til fulle fuglelister
    const birdItem = {
      taxonId: 4374,
      taxonName: 'kjøttmeis',
      scientificName: 'Parus major',
      speciesGroupId: '8',
    };
    state.currentResults = [birdItem];
    state.activeIndex = 0;
    chooseItem(0, state, dom, callbacks);

    expect(state.selectedSpeciesGroup).toBe('8');
    const birdActs = Array.from(dom.activitySelect.options).map((o) => o.dataset?.canonicalLabel || o.textContent);
    expect(birdActs).toContain('Stasjonær');
    expect(birdActs).toContain('Næringssøkende');
    const ageVals = Array.from(dom.ageSelect.options).map((o) => o.value);
    expect(ageVals).toContain('Adult');
    expect(ageVals).toContain('1K');
    const genderVals = Array.from(dom.genderSelect.options).map((o) => o.value);
    expect(genderVals).toEqual(['', 'Hann', 'Hunn', 'Hunnfarget', 'I par']);
    expect(ageGenderRow.style.display).toBe('flex');
    expect(genderWrap.style.display).toBe('');
    expect(extraGroupFieldsRow.style.display).toBe('none');

    expect(activeChangedEvents.map((d) => d.groupId)).toEqual(['14', '4', '8']);
    expect(switchedEvents.map((d) => d.groupId)).toEqual(['14', '4', '8']);
  });

  it('skjuler grøne lokalitetar og av-vel grøn lokalitet med varsel når anna enn fugl blir valt, medan eigen privat blir behalden', async () => {
    const { setAoSiteSuggestions } = await import('../../public/js/location.js');
    document.body.innerHTML = '';
    const mkInput = (value = '') => {
      const el = document.createElement('input');
      el.value = value;
      return el;
    };
    const mkSelect = () => document.createElement('select');
    const mkDiv = () => document.createElement('div');
    const mkCheckbox = () => {
      const el = document.createElement('input');
      el.type = 'checkbox';
      return el;
    };

    const dom = {
      placeInput: mkInput('Herdla'),
      aoSitesDropdown: mkDiv(),
      aoSitesEl: mkDiv(),
      privateSiteNotice: mkDiv(),
      input: mkInput(''),
      resultsEl: mkDiv(),
      resultCount: mkDiv(),
      countInput: mkInput('1'),
      countEstimatedCheckbox: mkCheckbox(),
      countUnknownCheckbox: mkCheckbox(),
      activitySelect: mkSelect(),
      activitySubmitBtn: document.createElement('button'),
      activityPillsEl: mkDiv(),
      ageSelect: mkSelect(),
      genderSelect: mkSelect(),
      unitSelect: mkSelect(),
      discoveryMethodSelect: mkSelect(),
      genderPairHint: mkDiv(),
      ageWrap: mkDiv(),
      genderWrap: mkDiv(),
      ageGenderRow: mkDiv(),
      unitWrap: mkDiv(),
      discoveryMethodWrap: mkDiv(),
      extraGroupFieldsRow: mkDiv(),
      sectionObservasjon: document.createElement('section'),
      sectionAktivitet: mkDiv(),
      rarityWarning: mkDiv(),
      rarityWarningHeader: mkDiv(),
      rarityWarningBody: mkDiv(),
    };

    const greenSite = { id: 123, name: 'Herdla', lat: 60.55, lon: 4.95, isMine: false, isPrivate: false };
    const ownPrivateSite = { id: 456, name: 'Min hage', lat: 60.54, lon: 4.94, isMine: true, isPrivate: true };
    const allSites = [greenSite, ownPrivateSite];

    const state = {
      selectedSpeciesGroup: '8',
      enabledSpeciesGroups: indexJson.groups.filter((g) => g.enabled),
      groupMeta: indexJson.groups.find((g) => String(g.id) === '8'),
      groupLists: normaliserArtsgruppeLister('8', { activities: activitiesJson }),
      observations: [],
      currentResults: [],
      activeIndex: -1,
      selectedSpecies: null,
      currentPlaceName: 'Herdla',
      currentPlaceId: 123,
      currentPlaceCoords: { lat: 60.55, lon: 4.95, isMine: false, isPrivate: false },
      currentPosition: { lat: 60.54, lon: 4.94 },
    };

    await preloadSpeciesGroupLists(['8', '14']);
    const notifications = [];

    const callbacks = {
      updateSectionStates: () => updateSectionStates(state, dom),
      onSpeciesGroupSwitch: (newGroupId) =>
        byttAktivArtsgruppe(newGroupId, state, dom, {
          commitFn: vi.fn(),
          updateSectionStates: () => updateSectionStates(state, dom),
          afterSwitch: (gid) => {
            const isNonBird = String(gid) !== '8';
            if (isNonBird && state.currentPlaceName && !state.currentPlaceCoords?.isMine) {
              const oldName = state.currentPlaceName;
              state._preserveSpeciesWithoutLocation = true;
              state.currentPlaceName = '';
              state.currentPlaceId = null;
              state.currentPlaceCoords = null;
              dom.placeInput.value = '';
              notifications.push(`Vel ein annan lokalitet enn ${oldName}`);
            }
            state.currentAoSites = setAoSiteSuggestions(
              allSites,
              state.currentPosition,
              dom.aoSitesDropdown,
              dom.aoSitesEl,
              dom.placeInput,
              vi.fn(),
              1000,
              'standard',
              isNonBird
            );
          },
        }),
    };

    // 1. Grøn lokalitet er vald, brukar vel fisk i fleirvalssøk
    const fishItem = {
      taxonId: 91234,
      taxonName: 'paddetorsk',
      scientificName: 'Raniceps raninus',
      speciesGroupId: '14',
    };
    state.currentResults = [fishItem];
    state.activeIndex = 0;
    chooseItem(0, state, dom, callbacks);

    expect(state.currentPlaceName).toBe('');
    expect(dom.placeInput.value).toBe('');
    expect(notifications.length).toBe(1);
    expect(state.currentAoSites.map((s) => s.name)).toEqual(['Min hage']);
    expect(dom.aoSitesDropdown.textContent).toContain('Min hage');
    expect(dom.aoSitesDropdown.textContent).not.toContain('Herdla');
    // Vald art og skjemafelt blir verande opne medan brukaren vel privat lokalitet
    expect(state.selectedSpecies?.taxonName).toBe('paddetorsk');
    expect(dom.input.value).toBe('paddetorsk');
    expect(dom.input.disabled).toBe(false);
    expect(dom.activitySelect.disabled).toBe(false);

    // 2. Dersom eigen privat lokalitet er vald frå før, skal den IKKE av-veljast ved sopp ('4')
    await preloadSpeciesGroupLists(['4']);
    state.currentPlaceName = 'Min hage';
    state.currentPlaceId = 456;
    state.currentPlaceCoords = { lat: 60.54, lon: 4.94, isMine: true, isPrivate: true };
    dom.placeInput.value = 'Min hage';
    const mushroomItem = {
      taxonId: 40001,
      taxonName: 'spiss fleinsopp',
      scientificName: 'Psilocybe semilanceata',
      speciesGroupId: '4',
    };
    state.currentResults = [mushroomItem];
    state.activeIndex = 0;
    chooseItem(0, state, dom, callbacks);

    expect(state.currentPlaceName).toBe('Min hage');
    expect(dom.placeInput.value).toBe('Min hage');
    expect(notifications.length).toBe(1);
    expect(state.currentAoSites.map((s) => s.name)).toEqual(['Min hage']);
  });

  it('byter automatisk tilbake til fugl og viser grøne lokalitetar når alle andre artsgrupper blir valde bort i fleirval', async () => {
    const { setAoSiteSuggestions } = await import('../../public/js/location.js');
    document.body.innerHTML = '';
    const mkInput = (value = '') => {
      const el = document.createElement('input');
      el.value = value;
      return el;
    };
    const mkSelect = () => document.createElement('select');
    const mkDiv = () => document.createElement('div');
    const mkCheckbox = () => {
      const el = document.createElement('input');
      el.type = 'checkbox';
      return el;
    };

    const dom = {
      placeInput: mkInput(''),
      aoSitesDropdown: mkDiv(),
      aoSitesEl: mkDiv(),
      privateSiteNotice: mkDiv(),
      input: mkInput('nordpadde'),
      resultsEl: mkDiv(),
      resultCount: mkDiv(),
      countInput: mkInput('1'),
      countEstimatedCheckbox: mkCheckbox(),
      countUnknownCheckbox: mkCheckbox(),
      activitySelect: mkSelect(),
      activitySubmitBtn: document.createElement('button'),
      activityPillsEl: mkDiv(),
      ageSelect: mkSelect(),
      genderSelect: mkSelect(),
      unitSelect: mkSelect(),
      discoveryMethodSelect: mkSelect(),
      genderPairHint: mkDiv(),
      ageWrap: mkDiv(),
      genderWrap: mkDiv(),
      ageGenderRow: mkDiv(),
      unitWrap: mkDiv(),
      discoveryMethodWrap: mkDiv(),
      extraGroupFieldsRow: mkDiv(),
      sectionObservasjon: document.createElement('section'),
      sectionAktivitet: mkDiv(),
      rarityWarning: mkDiv(),
      rarityWarningHeader: mkDiv(),
      rarityWarningBody: mkDiv(),
    };

    const greenSite = { id: 123, name: 'Herdla', lat: 60.55, lon: 4.95, isMine: false, isPrivate: false };
    const ownPrivateSite = { id: 456, name: 'Min hage', lat: 60.54, lon: 4.94, isMine: true, isPrivate: true };
    const allSites = [greenSite, ownPrivateSite];

    const groupsForTest = [
      { id: '8', nameNb: 'Fugler', nameNn: 'Fuglar', icon: '🦉', enabled: true },
      { id: '9', nameNb: 'Amfibier og reptiler', nameNn: 'Amfibium og reptil', icon: '🐸', enabled: true },
      { id: '1', nameNb: 'Karplanter', nameNn: 'Karplantar', icon: '🌿', enabled: true },
    ];

    setMultiSelectEnabled(true, groupsForTest, '8');
    toggleCheckedSpeciesGroup('9', groupsForTest, '8');
    toggleCheckedSpeciesGroup('1', groupsForTest, '8');

    const state = {
      selectedSpeciesGroup: '9',
      enabledSpeciesGroups: groupsForTest,
      groupMeta: groupsForTest[1],
      groupLists: normaliserArtsgruppeLister('9', { activities: activitiesJson }),
      observations: [],
      currentResults: [],
      activeIndex: -1,
      selectedSpecies: { taxonId: 100999, taxonName: 'nordpadde', speciesGroupId: '9' },
      currentPlaceName: '',
      currentPlaceId: null,
      currentPlaceCoords: null,
      currentPosition: { lat: 60.54, lon: 4.94 },
    };

    await preloadSpeciesGroupLists(['8', '9', '1']);

    const refreshSites = (gid) => {
      const onlyMine = String(gid) !== '8';
      state.currentAoSites = setAoSiteSuggestions(
        allSites,
        state.currentPosition,
        dom.aoSitesDropdown,
        dom.aoSitesEl,
        dom.placeInput,
        vi.fn(),
        1000,
        'standard',
        onlyMine
      );
      dom.privateSiteNotice.style.display = onlyMine ? 'block' : 'none';
    };
    refreshSites('9');
    expect(state.currentAoSites.map((s) => s.name)).toEqual(['Min hage']);
    expect(dom.privateSiteNotice.style.display).toBe('block');

    const switched = [];
    const onSwitchListener = (e) => switched.push(e.detail?.groupId);
    const onGroupsChanged = () => {
      const activeGroupIds = getActiveSearchGroupIds(state.selectedSpeciesGroup, state.enabledSpeciesGroups);
      const currentGid = String(state.selectedSpeciesGroup || '8').trim();
      if (activeGroupIds.length > 0 && !activeGroupIds.includes(currentGid)) {
        const selGid = String(state.selectedSpecies?.speciesGroupId || '');
        if (state.selectedSpecies && (!selGid || !activeGroupIds.includes(selGid))) {
          state.selectedSpecies = null;
          dom.input.value = '';
        }
        byttAktivArtsgruppe(activeGroupIds[0], state, dom, {
          commitFn: vi.fn(),
          updateSectionStates: () => updateSectionStates(state, dom),
          afterSwitch: (gid) => refreshSites(gid),
        });
      }
    };

    document.addEventListener('speciesgroup:switched', onSwitchListener);
    document.addEventListener('species-groups:changed', onGroupsChanged);
    try {
      // Fjern '9' -> står att med ['8', '1'] -> byter til '8' og viser grøne lokalitetar
      toggleCheckedSpeciesGroup('9', groupsForTest, '9');
      expect(state.selectedSpeciesGroup).toBe('8');
      expect(state.selectedSpecies).toBeNull();
      expect(dom.input.value).toBe('');
      expect(dom.privateSiteNotice.style.display).toBe('none');
      expect(state.currentAoSites.map((s) => s.name)).toEqual(['Herdla', 'Min hage']);
      expect(dom.aoSitesDropdown.textContent).toContain('Herdla');

      // Fjern òg '1' -> berre '8' att -> held fram på '8' med grøne lokalitetar
      toggleCheckedSpeciesGroup('1', groupsForTest, '8');
      expect(state.selectedSpeciesGroup).toBe('8');
      expect(switched).toEqual(['8']);
      expect(dom.aoSitesDropdown.textContent).toContain('Herdla');
    } finally {
      document.removeEventListener('species-groups:changed', onGroupsChanged);
      document.removeEventListener('speciesgroup:switched', onSwitchListener);
    }
  });

  it('shouldShowOnlyPrivateSites viser alltid både ålmenne og private lokalitetar når fugl (8) er avhuka i fleirval', async () => {
    const {
      isBirdIncludedInSearch,
      shouldShowOnlyPrivateSites,
      setMultiSelectEnabled,
      toggleCheckedSpeciesGroup,
    } = await import('../../public/js/species-group-prefs.js');

    const groupsForTest = [
      { id: '8', nameNb: 'Fugler', nameNn: 'Fuglar', icon: '🦉', enabled: true },
      { id: '11', nameNb: 'Pattedyr', nameNn: 'Pattedyr', icon: '🦌', enabled: true },
      { id: '1', nameNb: 'Karplanter', nameNn: 'Karplantar', icon: '🌿', enabled: true },
    ];

    // Einkeltval (fleirval AV): fugl ('8') viser begge, pattedyr ('11') berre private
    setMultiSelectEnabled(false, groupsForTest, '8');
    expect(isBirdIncludedInSearch('8', groupsForTest)).toBe(true);
    expect(shouldShowOnlyPrivateSites('8', groupsForTest)).toBe(false);
    expect(isBirdIncludedInSearch('11', groupsForTest)).toBe(false);
    expect(shouldShowOnlyPrivateSites('11', groupsForTest)).toBe(true);

    // Fleirval PÅ med fugl + pattedyr avhuka: sjølv etter eit pattedyrfunn (aktiv gruppe '11')
    // skal både ålmenne (grøne) og eigne private (gule) lokalitetar visast
    setMultiSelectEnabled(true, groupsForTest, '8');
    toggleCheckedSpeciesGroup('11', groupsForTest, '8');
    expect(isBirdIncludedInSearch('11', groupsForTest)).toBe(true);
    expect(shouldShowOnlyPrivateSites('11', groupsForTest)).toBe(false);
    expect(shouldShowOnlyPrivateSites('11', null)).toBe(false);

    // Fleirval PÅ utan fugl avhuka (berre pattedyr + karplantar): kun eigne private
    toggleCheckedSpeciesGroup('1', groupsForTest, '11');
    toggleCheckedSpeciesGroup('8', groupsForTest, '11');
    expect(isBirdIncludedInSearch('11', groupsForTest)).toBe(false);
    expect(shouldShowOnlyPrivateSites('11', groupsForTest)).toBe(true);
    expect(shouldShowOnlyPrivateSites('11', null)).toBe(true);
  });
});
