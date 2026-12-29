import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const searchOfflineSpeciesMock = vi.fn();
const searchOfflineGroupSpeciesMock = vi.fn(async () => []);
const loadOfflineSpeciesMock = vi.fn(async () => []);
const loadOfflineGroupSpeciesMock = vi.fn(async () => []);

vi.mock('../../public/js/species_offline.js', () => ({
  searchOfflineSpecies: searchOfflineSpeciesMock,
  searchOfflineGroupSpecies: searchOfflineGroupSpeciesMock,
  loadOfflineSpecies: loadOfflineSpeciesMock,
  loadOfflineGroupSpecies: loadOfflineGroupSpeciesMock,
}));

const { genererTaleSoketermer, sokArtOgUnderartLokalt, sokArtForGruppe, sokArterForGrupper, initTale } = await import('../../public/js/tale.js');
const { buildSpeciesResultItem, renderResults, chooseItem, fetchResults } = await import('../../public/js/species-search.js');
const { getLocalLearnedPairs } = await import('../../public/js/speech-learning.js');
const {
  WHISPER_MODEL_ID,
  WHISPER_STORAGE_KEY,
  WHISPER_REC_DIAG_KEY,
  _setWhisperWorkerFactoryForTests,
  terminateWhisperWorker,
} = await import('../../public/js/whisper-manager.js');

describe('genererTaleSoketermer', () => {
  it('renser tegnsetting, fjerner innledende artikkel, slår sammen særskriving og lager entallsformer', () => {
    expect(genererTaleSoketermer('Blåmeis.')).toEqual(['blåmeis']);
    expect(genererTaleSoketermer('en grå måke')).toContain('gråmåke');
    expect(genererTaleSoketermer('gråmåker')).toContain('gråmåke');
    expect(genererTaleSoketermer('sidensvanser')).toContain('sidensvans');
  });
});

describe('sokArtOgUnderartLokalt', () => {
  beforeEach(() => {
    searchOfflineSpeciesMock.mockReset();
  });

  it('utelater underarter som standard når #include-subtaxa ikke er aktivert, og filtrerer bort grupper', async () => {
    searchOfflineSpeciesMock.mockResolvedValue([
      { taxonName: 'gråmåke', nynorsk: 'gråmåse', scientificName: 'Larus argentatus' },
      { taxonName: 'gråmåke, underarten argentatus', isSub: true, scientificName: 'Larus argentatus argentatus' },
      { taxonName: 'ub. grå-/sildemåke', erGruppe: true, gruppeType: 'ubestemt' },
      { taxonName: 'måkefamilien', erGruppe: true, gruppeType: 'familie' },
    ]);

    const res = await sokArtOgUnderartLokalt(['Gråmåke.'], 'nn');
    expect(searchOfflineSpeciesMock).toHaveBeenCalledWith('gråmåke', false, 'nn');
    expect(res.query).toBe('gråmåke');
    expect(res.treff.map((x) => x.taxonName)).toEqual(['gråmåke']);
  });

  it('inkluderer underarter når includeSubtaxa er aktivert', async () => {
    searchOfflineSpeciesMock.mockResolvedValue([
      { taxonName: 'gråmåke', nynorsk: 'gråmåse', scientificName: 'Larus argentatus' },
      { taxonName: 'gråmåke, underarten argentatus', isSub: true, scientificName: 'Larus argentatus argentatus' },
      { taxonName: 'ub. grå-/sildemåke', erGruppe: true, gruppeType: 'ubestemt' },
    ]);

    const res = await sokArtOgUnderartLokalt(['Gråmåke.'], 'nn', { includeSubtaxa: true });
    expect(searchOfflineSpeciesMock).toHaveBeenCalledWith('gråmåke', true, 'nn');
    expect(res.treff.map((x) => x.taxonName)).toEqual([
      'gråmåke',
      'gråmåke, underarten argentatus',
    ]);
  });

  it('finner sammensatt art selv om talegjenkjenningen delte ordet («grå måke» → «gråmåke»)', async () => {
    searchOfflineSpeciesMock.mockImplementation(async (term) => {
      if (term === 'gråmåke') {
        return [{ taxonName: 'gråmåke', nynorsk: 'gråmåse', scientificName: 'Larus argentatus' }];
      }
      return [];
    });

    const res = await sokArtOgUnderartLokalt(['grå måke'], 'nb');
    expect(res.query).toBe('gråmåke');
    expect(res.treff[0].taxonName).toBe('gråmåke');
  });

  it('finner flerords-underart («rødvingetrost coburni») når underarter er aktivert', async () => {
    searchOfflineSpeciesMock.mockImplementation(async (term) => {
      if (term === 'rødvingetrost') {
        return [
          { taxonName: 'rødvingetrost', nynorsk: 'raudvengtrast', scientificName: 'Turdus iliacus' },
          {
            taxonName: 'rødvingetrost, underarten coburni',
            nynorsk: 'raudvengtrast, underarten coburni',
            scientificName: 'Turdus iliacus coburni',
            isSub: true,
          },
        ];
      }
      return [];
    });

    const res = await sokArtOgUnderartLokalt(['rødvingetrost coburni'], 'nb', { includeSubtaxa: true });
    expect(res.treff.map((x) => x.taxonName)).toEqual(['rødvingetrost, underarten coburni']);
  });
});

describe('initTale (lokalt Web Speech-søk etter art og underart)', () => {
  const store = {};

  beforeEach(() => {
    for (const k of Object.keys(store)) delete store[k];
    searchOfflineSpeciesMock.mockReset();
    vi.stubGlobal('localStorage', {
      getItem: vi.fn((key) => store[key] ?? null),
      setItem: vi.fn((key, value) => { store[key] = String(value); }),
      removeItem: vi.fn((key) => { delete store[key]; }),
    });
    document.body.innerHTML = `
      <div id="tale-boble" class="tale-boble" hidden></div>
      <div class="input-wrap">
        <input type="text" id="place" />
      </div>
      <div class="input-wrap tale-felt-wrap">
        <input type="text" id="search" />
        <button type="button" class="tale-knapp" data-tale-felt="art"></button>
      </div>
      <div id="results" class="results"></div>
    `;
  });

  afterEach(() => {
    delete window.SpeechRecognition;
    delete window.webkitSpeechRecognition;
  });

  it('viser mikrofonknappen i artsfeltet som standard og gir tilbakemelding uten SpeechRecognition', () => {
    initTale({ state: {}, dom: { input: document.getElementById('search') } });
    const knapp = document.querySelector('.tale-knapp[data-tale-felt="art"]');
    expect(knapp.hidden).toBe(false);
    expect(knapp.closest('.tale-felt-wrap').classList.contains('har-tale-knapp')).toBe(true);

    knapp.click();
    const boble = document.getElementById('tale-boble');
    expect(boble.hidden).toBe(false);
    expect(boble.textContent).toContain('ikkje støtta');
  });

  it('skjuler mikrofonknappen når taleKommandoer_v1 er skrudd av (0)', () => {
    store.taleKommandoer_v1 = '0';
    initTale({ state: {}, dom: { input: document.getElementById('search') } });
    const knapp = document.querySelector('.tale-knapp[data-tale-felt="art"]');
    expect(knapp.hidden).toBe(true);
    expect(knapp.closest('.tale-felt-wrap').classList.contains('har-tale-knapp')).toBe(false);
  });

  it('viser tilbakemelding på nynorsk når app_language_v1 er nn', () => {
    store.app_language_v1 = 'nn';
    initTale({ state: {}, dom: { input: document.getElementById('search') } });
    document.querySelector('.tale-knapp[data-tale-felt="art"]').click();
    const boble = document.getElementById('tale-boble');
    expect(boble.hidden).toBe(false);
    expect(boble.textContent).toBe('Talegjenkjenning vert ikkje støtta i denne nettlesaren');
  });

  it('bruker nettleserens SpeechRecognition til å fylle søkefelt og vise lokale artstreff uten nettverkskall', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    searchOfflineSpeciesMock.mockResolvedValue([
      { taxonName: 'blåmeis', nynorsk: 'blåmeis', scientificName: 'Cyanistes caeruleus' },
      { taxonName: 'blåmeis, underarten caeruleus', isSub: true, scientificName: 'Cyanistes caeruleus caeruleus' },
    ]);

    let recInstance = null;
    window.SpeechRecognition = class MockSpeechRecognition {
      constructor() {
        recInstance = this;
        this.lang = '';
        this.interimResults = false;
        this.maxAlternatives = 1;
        this.continuous = false;
      }
      start() {
        this.onstart?.();
      }
      stop() {}
    };

    const searchEl = document.getElementById('search');
    const resultsEl = document.getElementById('results');
    const state = { currentResults: [], activeIndex: -1, selectedSpecies: null };
    const visResultater = vi.fn();
    const oppdaterSkjema = vi.fn();

    initTale({
      state,
      dom: { input: searchEl, resultsEl },
      visResultater,
      oppdaterSkjema,
    });

    document.querySelector('.tale-knapp[data-tale-felt="art"]').click();
    expect(recInstance).not.toBeNull();
    expect(recInstance.lang).toBe('nb-NO');

    recInstance.onresult({
      results: [
        Object.assign([{ transcript: 'Blåmeis.' }], { isFinal: true }),
      ],
    });

    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(searchEl.value).toBe('blåmeis');
    expect(state.currentResults.map((x) => x.taxonName)).toEqual([
      'blåmeis',
    ]);
    expect(state.activeIndex).toBe(0);
    expect(visResultater).toHaveBeenCalledTimes(1);
    expect(oppdaterSkjema).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled();

    vi.unstubAllGlobals();
  });

  it('holder tale-boblen innenfor skjermkantene når knappen er nær bunnen eller venstre kant', () => {
    const knapp = document.querySelector('.tale-knapp[data-tale-felt="art"]');
    const boble = document.getElementById('tale-boble');

    Object.defineProperty(window, 'innerWidth', { value: 360, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 640, configurable: true });
    knapp.getBoundingClientRect = () => ({
      top: 590,
      bottom: 626,
      left: 80,
      right: 116,
      width: 36,
      height: 36,
    });
    boble.getBoundingClientRect = () => ({
      top: 0,
      bottom: 120,
      left: 0,
      right: 280,
      width: 280,
      height: 120,
    });

    initTale({ state: {}, dom: { input: document.getElementById('search') } });
    knapp.click();

    const top = parseInt(boble.style.top, 10);
    const left = parseInt(boble.style.left, 10);
    expect(top).toBeGreaterThanOrEqual(12);
    expect(top + 120).toBeLessThanOrEqual(640 - 12);
    expect(left).toBeGreaterThanOrEqual(12);
    expect(left + 280).toBeLessThanOrEqual(360 - 12);
  });
});

describe('initTale (utføring av talekommandoer)', () => {
  const store = {};

  beforeEach(() => {
    for (const k of Object.keys(store)) delete store[k];
    store.app_language_v1 = 'nn';
    searchOfflineSpeciesMock.mockReset();
    vi.stubGlobal('localStorage', {
      getItem: vi.fn((key) => store[key] ?? null),
      setItem: vi.fn((key, value) => { store[key] = String(value); }),
      removeItem: vi.fn((key) => { delete store[key]; }),
    });
    document.body.innerHTML = `
      <div id="tale-boble" class="tale-boble" hidden></div>
      <div class="input-wrap">
        <input type="text" id="place" value="Hiskjo" />
      </div>
      <div class="input-wrap tale-felt-wrap">
        <input type="text" id="search" />
        <button type="button" class="tale-knapp" data-tale-felt="art"></button>
      </div>
      <input type="number" id="count" value="1" />
      <input type="checkbox" id="count-unknown" />
      <input type="checkbox" id="count-estimated" />
      <select id="age">
        <option value="">Ukjend</option>
        <option value="2K+">2K+</option>
      </select>
      <select id="gender">
        <option value="">Ukjend</option>
        <option value="Hann">Hann</option>
      </select>
      <select id="activity">
        <option value="">Vel aktivitet</option>
        <option value="Stasjonær" data-canonical-label="Stasjonær">Stasjonær</option>
        <option value="Sang/spill, ikke hekking" data-canonical-label="Sang/spill, ikke hekking">Syngjande</option>
      </select>
      <div id="results" class="results"></div>
    `;
  });

  afterEach(() => {
    delete window.SpeechRecognition;
    delete window.webkitSpeechRecognition;
    vi.unstubAllGlobals();
  });

  function setupSpeechDom(state, extra = {}) {
    let recInstance = null;
    window.SpeechRecognition = class MockSpeechRecognition {
      constructor() { recInstance = this; }
      start() { this.onstart?.(); }
      stop() {}
    };

    const dom = {
      input: document.getElementById('search'),
      placeInput: document.getElementById('place'),
      resultsEl: document.getElementById('results'),
      countInput: document.getElementById('count'),
      countUnknownCheckbox: document.getElementById('count-unknown'),
      countEstimatedCheckbox: document.getElementById('count-estimated'),
      ageSelect: document.getElementById('age'),
      genderSelect: document.getElementById('gender'),
      activitySelect: document.getElementById('activity'),
    };
    const lagreListe = vi.fn();
    const visListe = vi.fn();
    const registrerObservasjon = vi.fn();
    const varsle = vi.fn();

    initTale({
      state,
      dom,
      visResultater: vi.fn(),
      oppdaterSkjema: vi.fn(),
      lagreListe,
      visListe,
      registrerObservasjon,
      varsle,
      ...extra,
    });

    const say = async (transcript) => {
      document.querySelector('.tale-knapp[data-tale-felt="art"]').click();
      recInstance.onresult({
        results: [Object.assign([{ transcript }], { isFinal: true })],
      });
      await new Promise((resolve) => setTimeout(resolve, 10));
    };

    return { dom, say, lagreListe, visListe, registrerObservasjon, varsle };
  }

  it('fyller ut antall og alder i skjemaet ved «to gråmåsa 2k+»', async () => {
    searchOfflineSpeciesMock.mockResolvedValue([
      { taxonName: 'gråmåke', nynorsk: 'gråmåse', scientificName: 'Larus argentatus' },
    ]);
    const state = { currentResults: [], activeIndex: -1, selectedSpecies: null, observations: [] };
    const { dom, say, registrerObservasjon } = setupSpeechDom(state);

    await say('to gråmåsa 2k+');

    expect(state.selectedSpecies?.taxonName).toBe('gråmåke');
    expect(dom.countInput.value).toBe('2');
    expect(dom.ageSelect.value).toBe('2K+');
    expect(registrerObservasjon).not.toHaveBeenCalled();
  });

  it('øker antall på eksisterende rad ved «legg te fira gråmåsa» og støtter angre', async () => {
    const gramo = { taxonName: 'gråmåke', nynorsk: 'gråmåse', scientificName: 'Larus argentatus' };
    searchOfflineSpeciesMock.mockResolvedValue([gramo]);
    const obs = { species: gramo, count: 2, placeName: 'Hiskjo', activity: 'Stasjonær' };
    const state = { currentResults: [], activeIndex: -1, selectedSpecies: null, observations: [obs] };
    const { say, lagreListe, visListe, varsle } = setupSpeechDom(state);

    await say('legg te fira gråmåsa');

    expect(obs.count).toBe(6);
    expect(lagreListe).toHaveBeenCalledTimes(1);
    expect(visListe).toHaveBeenCalledTimes(1);
    expect(varsle).toHaveBeenCalledTimes(1);

    // Angre tilbakestiller antallet
    varsle.mock.calls[0][1].onUndo();
    expect(obs.count).toBe(2);
    expect(lagreListe).toHaveBeenCalledTimes(2);
  });

  it('reduserer antall ved «fjern tre kråke» og sletter raden når rest <= 0', async () => {
    const krake = { taxonName: 'kråke', nynorsk: 'kråke', scientificName: 'Corvus corone' };
    searchOfflineSpeciesMock.mockResolvedValue([krake]);
    const obs = { species: krake, count: 5, placeName: 'Hiskjo', activity: 'Stasjonær' };
    const state = { currentResults: [], activeIndex: -1, selectedSpecies: null, observations: [obs] };
    const { say, varsle } = setupSpeechDom(state);

    await say('fjern tre kråke');
    expect(obs.count).toBe(2);

    await say('fjern tre kråke');
    expect(state.observations.length).toBe(0);

    // Angre gjenoppretter slettet rad
    varsle.mock.calls[1][1].onUndo();
    expect(state.observations.length).toBe(1);
    expect(state.observations[0].count).toBe(2);
  });

  it('setter estimert antall på rad ved «legg til at antal pilfink er estimert» og lar bruker velge ved flere rader', async () => {
    const pilfink = { taxonName: 'pilfink', nynorsk: 'pilfink', scientificName: 'Passer montanus' };
    searchOfflineSpeciesMock.mockResolvedValue([pilfink]);
    const obs1 = { species: pilfink, count: 4, placeName: 'Hiskjo', activity: 'Stasjonær' };
    const obs2 = { species: pilfink, count: 8, placeName: 'Hiskjo', activity: 'Trekkende' };
    const state = { currentResults: [], activeIndex: -1, selectedSpecies: null, observations: [obs1] };
    const { say, varsle } = setupSpeechDom(state);

    await say('legg til at antal pilfink er estimert');
    expect(obs1.comment).toBe('Estimert antal');
    varsle.mock.calls[0][1].onUndo();
    expect(obs1.comment).toBeUndefined();

    // Med to rader i lista skal tale-boblen vise valgknapper
    state.observations.push(obs2);
    await say('legg til at antal pilfink er estimert');
    const btns = document.querySelectorAll('#tale-boble .tale-kandidat-btn');
    expect(btns.length).toBe(2);
    btns[1].click();
    expect(obs2.comment).toBe('Estimert antal');
  });
});

describe('initTale (artsgruppe-avgrenset talesøk for pattedyr og fremtidige grupper)', () => {
  const store = {};

  beforeEach(() => {
    for (const k of Object.keys(store)) delete store[k];
    store.app_language_v1 = 'nn';
    searchOfflineSpeciesMock.mockReset();
    loadOfflineSpeciesMock.mockReset();
    loadOfflineSpeciesMock.mockResolvedValue([]);
    vi.stubGlobal('localStorage', {
      getItem: vi.fn((key) => store[key] ?? null),
      setItem: vi.fn((key, value) => { store[key] = String(value); }),
      removeItem: vi.fn((key) => { delete store[key]; }),
    });
    document.body.innerHTML = `
      <div id="tale-boble" class="tale-boble" hidden></div>
      <div class="input-wrap"><input type="text" id="place" value="Skogteigen min" /></div>
      <div class="input-wrap tale-felt-wrap">
        <input type="text" id="search" />
        <button type="button" class="tale-knapp" data-tale-felt="art"></button>
      </div>
      <input type="number" id="count" value="1" />
      <select id="age"><option value="">Ikkje oppgjeve</option></select>
      <select id="gender"><option value="">Ikkje oppgjeve</option></select>
      <select id="activity"><option value="23" data-canonical-label="Stasjonær">Stasjonær</option></select>
      <div id="results" class="results"></div>
    `;
  });

  afterEach(() => {
    delete window.SpeechRecognition;
    delete window.webkitSpeechRecognition;
    vi.unstubAllGlobals();
  });

  it('søker kun i pattedyr (' + "'11'" + ') og aldri i fuglebasen når appen er i pattedyrmodus', async () => {
    let recInstance = null;
    window.SpeechRecognition = class MockSpeechRecognition {
      constructor() { recInstance = this; }
      start() { this.onstart?.(); }
      stop() {}
    };

    const sokGruppeArter = vi.fn(async (term, opts) => {
      expect(opts.speciesGroup).toBe('11');
      if (term === 'kjøttmeis') {
        // Selv om en mock returnerer en fugl med speciesGroupId '8', skal den filtreres bort
        return {
          source: 'ao',
          results: [{ taxonId: 99, taxonName: 'kjøttmeis', speciesGroupId: '8' }],
        };
      }
      if (term === 'rødrev') {
        return {
          source: 'ao',
          results: [{ taxonId: 48200, taxonName: 'rødrev', speciesGroupId: '11', scientificName: 'Vulpes vulpes' }],
        };
      }
      return { source: 'ao', results: [] };
    });

    const state = {
      selectedSpeciesGroup: '11',
      currentResults: [],
      activeIndex: -1,
      selectedSpecies: null,
      observations: [],
    };
    const dom = {
      input: document.getElementById('search'),
      placeInput: document.getElementById('place'),
      resultsEl: document.getElementById('results'),
      countInput: document.getElementById('count'),
      ageSelect: document.getElementById('age'),
      genderSelect: document.getElementById('gender'),
      activitySelect: document.getElementById('activity'),
    };
    const velgArt = vi.fn((item) => { state.selectedSpecies = item; });

    initTale({
      state,
      dom,
      getSpeciesGroup: () => state.selectedSpeciesGroup,
      sokGruppeArter,
      velgArt,
      visResultater: vi.fn(),
      oppdaterSkjema: vi.fn(),
    });

    const say = async (transcript) => {
      document.querySelector('.tale-knapp[data-tale-felt="art"]').click();
      recInstance.onresult({ results: [Object.assign([{ transcript }], { isFinal: true })] });
      await new Promise((r) => setTimeout(r, 15));
    };

    // 1. Fuglenavn skal aldri gi treff eller slå opp i fuglebasen
    await say('kjøttmeis');
    expect(searchOfflineSpeciesMock).not.toHaveBeenCalled();
    expect(loadOfflineSpeciesMock).not.toHaveBeenCalled();
    expect(state.currentResults).toEqual([]);
    expect(state.selectedSpecies).toBeNull();

    // 2. Pattedyr på nynorsk/dialekt («to raudrev») oversettes til AO-søk med speciesGroup '11' og velger rødrev
    await say('to raudrev');
    expect(searchOfflineSpeciesMock).not.toHaveBeenCalled();
    expect(loadOfflineSpeciesMock).not.toHaveBeenCalled();
    expect(velgArt).toHaveBeenCalledTimes(1);
    expect(state.selectedSpecies?.taxonName).toBe('rødrev');
    expect(String(state.selectedSpecies?.speciesGroupId)).toBe('11');
    expect(dom.countInput.value).toBe('2');

    // 3. Fremtidig artsgruppe (f.eks. '14' Sommerfugler) følger automatisk aktiv gruppe uten spesialkode
    state.selectedSpeciesGroup = '14';
    state.selectedSpecies = null;
    sokGruppeArter.mockImplementationOnce(async (term, opts) => {
      expect(opts.speciesGroup).toBe('14');
      return {
        source: 'ao',
        results: [{ taxonId: 61000, taxonName: 'neslesommerfugl', speciesGroupId: '14' }],
      };
    });
    await say('neslesommerfugl');
    expect(searchOfflineSpeciesMock).not.toHaveBeenCalled();
    expect(state.currentResults.map((x) => x.taxonName)).toEqual(['neslesommerfugl']);
  });
});

describe('initTale (NB-Whisper offline og iPadOS trykk/berøring i amfibiemodus)', () => {
  const store = {};
  let trackStopSpy;

  function makeSpeech48k() {
    const out = new Float32Array(24000);
    for (let i = 0; i < out.length; i++) {
      out[i] = 0.2 * Math.sin((2 * Math.PI * 440 * i) / 48000);
    }
    return out;
  }

  function installWhisperAndRecorderMocks({ delayGetUserMediaMs = 0, transcript = 'nordfirfisle' } = {}) {
    trackStopSpy = vi.fn();
    let getUserMediaCalls = 0;
    let processorRef = null;
    const workerMessages = [];

    class MockWorker {
      constructor() { this.listeners = new Set(); }
      addEventListener(type, fn) { if (type === 'message') this.listeners.add(fn); }
      removeEventListener(type, fn) { if (type === 'message') this.listeners.delete(fn); }
      postMessage(msg) {
        workerMessages.push(msg);
        queueMicrotask(() => {
          for (const fn of this.listeners) {
            if (msg.type === 'preload') {
              fn({ data: { type: 'ready', id: msg.id, device: 'wasm' } });
            } else if (msg.type === 'transcribe') {
              fn({ data: { type: 'result', id: msg.id, text: transcript, device: 'wasm', durationMs: 12 } });
            }
          }
        });
      }
      terminate() {}
    }

    _setWhisperWorkerFactoryForTests(() => new MockWorker());

    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: vi.fn(async () => {
          getUserMediaCalls += 1;
          if (delayGetUserMediaMs > 0) {
            await new Promise((r) => setTimeout(r, delayGetUserMediaMs));
          }
          const localStopSpy = trackStopSpy;
          const track = { stop: localStopSpy, readyState: 'live' };
          return {
            getTracks: () => [track],
            getAudioTracks: () => [track],
          };
        }),
      },
    });

    const speech48k = makeSpeech48k();
    vi.stubGlobal('AudioContext', class MockAudioContext {
      constructor() {
        this.sampleRate = 48000;
        this.state = 'suspended';
        this.destination = {};
      }
      resume() {
        this.state = 'running';
        return Promise.resolve();
      }
      createMediaStreamSource() { return { connect: vi.fn(), disconnect: vi.fn() }; }
      createScriptProcessor() {
        processorRef = { onaudioprocess: null, connect: vi.fn(), disconnect: vi.fn() };
        return processorRef;
      }
      createGain() { return { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() }; }
      async decodeAudioData() {
        return {
          numberOfChannels: 1,
          sampleRate: 48000,
          duration: 0.5,
          length: speech48k.length,
          getChannelData: () => speech48k,
        };
      }
      close() { return Promise.resolve(); }
    });

    vi.stubGlobal('OfflineAudioContext', undefined);
    vi.stubGlobal('MediaRecorder', class MockMediaRecorder {
      static isTypeSupported(mime) { return mime === 'audio/mp4'; }
      constructor() { this.state = 'inactive'; this.mimeType = 'audio/mp4'; }
      start() { this.state = 'recording'; }
      stop() {
        this.state = 'inactive';
        this.ondataavailable?.({ data: new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'audio/mp4' }) });
        this.onstop?.();
      }
    });

    return {
      getCalls: () => getUserMediaCalls,
      feedSpeech: () => {
        processorRef?.onaudioprocess?.({ inputBuffer: { getChannelData: () => speech48k } });
      },
      workerMessages,
    };
  }

  beforeEach(() => {
    terminateWhisperWorker();
    for (const k of Object.keys(store)) delete store[k];
    store.app_language_v1 = 'nn';
    store[WHISPER_STORAGE_KEY] = JSON.stringify({
      ready: true,
      modelId: WHISPER_MODEL_ID,
      bytes: 80 * 1024 * 1024,
      device: 'wasm',
    });
    vi.stubGlobal('localStorage', {
      getItem: vi.fn((key) => store[key] ?? null),
      setItem: vi.fn((key, value) => { store[key] = String(value); }),
      removeItem: vi.fn((key) => { delete store[key]; }),
    });
    document.body.innerHTML = `
      <div id="tale-boble" class="tale-boble" hidden></div>
      <div class="input-wrap"><input type="text" id="place" value="Dammen" /></div>
      <div class="input-wrap tale-felt-wrap">
        <input type="text" id="search" />
        <button type="button" class="tale-knapp" data-tale-felt="art"></button>
      </div>
      <input type="number" id="count" value="1" />
      <select id="age"><option value="">Ikkje oppgjeve</option></select>
      <select id="gender"><option value="">Ikkje oppgjeve</option></select>
      <select id="activity"><option value="23" data-canonical-label="Stasjonær">Stasjonær</option></select>
      <div id="results" class="results"></div>
    `;
  });

  afterEach(() => {
    terminateWhisperWorker();
    _setWhisperWorkerFactoryForTests(null);
    vi.unstubAllGlobals();
  });

  it('tåler raskt iPad-trykk medan getUserMedia ventar og finn nordfirfisle i amfibiemodus utan «Høyrde ingenting»', async () => {
    const env = installWhisperAndRecorderMocks({ delayGetUserMediaMs: 40, transcript: 'nordfirfisle' });
    const state = {
      selectedSpeciesGroup: '9',
      groupMeta: {
        id: '9',
        nameNn: 'Amfibium og reptil',
        voiceSeedNames: ['nordfirfisle', 'buttsnutefrosk'],
      },
      currentResults: [],
      activeIndex: -1,
      selectedSpecies: null,
      observations: [],
    };
    const velgArt = vi.fn((item) => { state.selectedSpecies = item; });
    const sokGruppeArter = vi.fn(async (term, opts) => {
      expect(opts.speciesGroup).toBe('9');
      return {
        source: 'offline',
        hasOfflineList: true,
        results: [
          {
            id: 1590,
            taxonId: 1590,
            taxonName: 'nordfirfisle',
            norwegian: 'nordfirfisle',
            latin: 'Zootoca vivipara',
            scientificName: 'Zootoca vivipara',
            speciesGroupId: '9',
          },
        ],
      };
    });

    initTale({
      state,
      dom: {
        input: document.getElementById('search'),
        placeInput: document.getElementById('place'),
        resultsEl: document.getElementById('results'),
        countInput: document.getElementById('count'),
      },
      getSpeciesGroup: () => '9',
      speciesGroupMeta: () => state.groupMeta,
      sokGruppeArter,
      velgArt,
      visResultater: vi.fn(),
      oppdaterSkjema: vi.fn(),
    });

    const knapp = document.querySelector('.tale-knapp[data-tale-felt="art"]');
    const boble = document.getElementById('tale-boble');

    // Simuler raskt iPad-trykk: pointerdown -> pointerup -> click før getUserMedia har svara
    knapp.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
    knapp.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, button: 0 }));
    knapp.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    // Vent til getUserMedia har svara: skal stå i opptaksmodus, ikkje ha stoppa eller kalla getUserMedia to gonger
    await new Promise((r) => setTimeout(r, 60));
    expect(env.getCalls()).toBe(1);
    expect(knapp.dataset.tilstand).toBe('opptak');

    // Brukaren snakkar og trykker ein gong til for å stoppa
    env.feedSpeech();
    knapp.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
    knapp.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, button: 0 }));
    knapp.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    await new Promise((r) => setTimeout(r, 400));
    expect(velgArt).toHaveBeenCalledTimes(1);
    expect(state.selectedSpecies?.taxonName).toBe('nordfirfisle');
    expect(document.getElementById('search').value).toBe('nordfirfisle');
    expect(state.voiceConfirmPending).toBe(true);
    expect(state.currentResults[0]?.taxonName).toBe('nordfirfisle');
    expect(state.currentResults[0]?._taleConfidence).toBeGreaterThan(0);
    expect(boble.hidden).toBe(true);
    expect(boble.textContent).not.toContain('Høyrde ingenting');
  });

  it('stoppar push-to-talk når fingeren glir utanfor knappen og slepp på document', async () => {
    const env = installWhisperAndRecorderMocks({ delayGetUserMediaMs: 0, transcript: 'nordfirfisle' });
    const state = { selectedSpeciesGroup: '9', currentResults: [], activeIndex: -1, selectedSpecies: null, observations: [] };
    const velgArt = vi.fn((item) => { state.selectedSpecies = item; });

    initTale({
      state,
      dom: { input: document.getElementById('search'), resultsEl: document.getElementById('results') },
      getSpeciesGroup: () => '9',
      sokGruppeArter: vi.fn(async () => ({
        source: 'offline',
        hasOfflineList: true,
        results: [{ id: 1590, taxonId: 1590, taxonName: 'nordfirfisle', speciesGroupId: '9' }],
      })),
      velgArt,
    });

    const knapp = document.querySelector('.tale-knapp[data-tale-felt="art"]');
    knapp.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
    await new Promise((r) => setTimeout(r, 380));
    env.feedSpeech();

    // Brukaren slepper fingeren utanfor sjølve knappen (på document)
    document.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, button: 0 }));
    await new Promise((r) => setTimeout(r, 400));

    expect(velgArt).toHaveBeenCalledTimes(1);
    expect(state.selectedSpecies?.taxonName).toBe('nordfirfisle');
  });

  it('søkjer robust offline berre i aktuell artsgruppe (tåler feilhøyring og fôrar Whisper-prompt utan fuglenamn)', async () => {
    const amfibieListe = [
      { id: 1580, norwegian: 'buttsnutefrosk', latin: 'Rana temporaria', speciesGroupId: '9', antallFunn: 65000 },
      { id: 1592, norwegian: 'hoggorm', latin: 'Vipera berus', speciesGroupId: '9', antallFunn: 55000 },
      { id: 1590, norwegian: 'nordfirfisle', latin: 'Zootoca vivipara', speciesGroupId: '9', antallFunn: 42000 },
      { id: 1570, norwegian: 'småsalamander', latin: 'Lissotriton vulgaris', speciesGroupId: '9', antallFunn: 19000 },
      { id: 1595, norwegian: 'stålorm', latin: 'Anguis fragilis', speciesGroupId: '9', antallFunn: 28000 },
    ];
    loadOfflineGroupSpeciesMock.mockReset();
    loadOfflineGroupSpeciesMock.mockResolvedValue(amfibieListe);
    loadOfflineSpeciesMock.mockReset();
    searchOfflineSpeciesMock.mockReset();

    const fetchSpy = vi.fn(async () => { throw new Error('Offline'); });
    vi.stubGlobal('fetch', fetchSpy);
    store.network_mode_v1 = 'offline';

    // 1. Feilhøyrt «norfirfisle» (manglar «d») skal framleis matcha nordfirfisle offline via gruppe '9'
    const env = installWhisperAndRecorderMocks({ delayGetUserMediaMs: 0, transcript: 'norfirfisle' });
    const state = {
      selectedSpeciesGroup: '9',
      groupMeta: {
        id: '9',
        nameNn: 'Amfibium og reptil',
        speciesFile: 'arter_9.json',
        voiceSeedNames: ['buttsnutefrosk'],
      },
      currentResults: [],
      activeIndex: -1,
      selectedSpecies: null,
      observations: [
        { speciesGroupId: '8', species: { taxonName: 'kjøttmeis', speciesGroupId: '8' } },
      ],
    };
    const velgArt = vi.fn((item) => { state.selectedSpecies = item; });

    initTale({
      state,
      dom: {
        input: document.getElementById('search'),
        placeInput: document.getElementById('place'),
        resultsEl: document.getElementById('results'),
        countInput: document.getElementById('count'),
      },
      getSpeciesGroup: () => '9',
      speciesGroupMeta: () => state.groupMeta,
      velgArt,
      visResultater: vi.fn(),
      oppdaterSkjema: vi.fn(),
    });

    const knapp = document.querySelector('.tale-knapp[data-tale-felt="art"]');
    knapp.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
    knapp.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, button: 0 }));
    knapp.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 20));
    env.feedSpeech();
    knapp.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
    knapp.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, button: 0 }));
    knapp.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 400));

    expect(velgArt).toHaveBeenCalledTimes(1);
    expect(state.selectedSpecies?.taxonName).toBe('nordfirfisle');
    expect(String(state.selectedSpecies?.speciesGroupId)).toBe('9');
    expect(loadOfflineSpeciesMock).not.toHaveBeenCalled();
    expect(searchOfflineSpeciesMock).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();

    // Whisper-prompten skal innehalda artsnamn frå arter_9.json og ingen fuglenamn
    const transcribeMsg = env.workerMessages.find((m) => m.type === 'transcribe');
    const prompt = transcribeMsg?.options?.initial_prompt || '';
    expect(prompt).toContain('nordfirfisle');
    expect(prompt).toContain('småsalamander');
    expect(prompt).not.toContain('kjøttmeis');
    expect(prompt).not.toContain('lauvsongar');

    // 2. Eit fuglenamn («kjøttmeis») i amfibiemodus offline skal gi 0 treff utan nettverkskall
    const fuglRes = await sokArtForGruppe(['kjøttmeis'], '9', 'nn', { speciesFile: 'arter_9.json' });
    expect(fuglRes.source).toBe('offline_empty');
    expect(fuglRes.hasOfflineList).toBe(true);
    expect(fuglRes.treff).toEqual([]);
    expect(fuglRes.match?.topMatch).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();

    loadOfflineGroupSpeciesMock.mockReset();
    loadOfflineGroupSpeciesMock.mockResolvedValue([]);
    delete store.network_mode_v1;
  });

  it('handterer tale:pointerdown på same måte som .tale-knapp (raskt trykk togglar, hald inne -> slepp)', async () => {
    const env = installWhisperAndRecorderMocks({ delayGetUserMediaMs: 0, transcript: 'nordfirfisle' });
    const state = { selectedSpeciesGroup: '9', currentResults: [], activeIndex: -1, selectedSpecies: null, observations: [] };
    const velgArt = vi.fn((item) => { state.selectedSpecies = item; });

    initTale({
      state,
      dom: { input: document.getElementById('search'), resultsEl: document.getElementById('results') },
      getSpeciesGroup: () => '9',
      sokGruppeArter: vi.fn(async () => ({
        source: 'offline',
        hasOfflineList: true,
        results: [{ id: 1590, taxonId: 1590, taxonName: 'nordfirfisle', speciesGroupId: '9' }],
      })),
      velgArt,
    });

    const knapp = document.querySelector('.tale-knapp[data-tale-felt="art"]');

    // 1. Raskt trykk via botnmeny (tale:pointerdown -> pointerup -> tale:toggle) aktiverer og held opptak ope
    document.dispatchEvent(new CustomEvent('tale:pointerdown', { detail: { felt: 'art' } }));
    document.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, button: 0 }));
    document.dispatchEvent(new CustomEvent('tale:toggle', { detail: { felt: 'art' } }));
    await new Promise((r) => setTimeout(r, 25));

    expect(env.getCalls()).toBe(1);
    expect(knapp.dataset.tilstand).toBe('opptak');

    // Andre raske trykk deaktiverer opptaket og transkriberer
    env.feedSpeech();
    document.dispatchEvent(new CustomEvent('tale:pointerdown', { detail: { felt: 'art' } }));
    document.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, button: 0 }));
    document.dispatchEvent(new CustomEvent('tale:toggle', { detail: { felt: 'art' } }));
    await new Promise((r) => setTimeout(r, 400));

    expect(velgArt).toHaveBeenCalledTimes(1);
    expect(knapp.dataset.tilstand).toBe('klar');

    // 2. Hald inne (>= 350 ms) -> ta opp -> slepp stoppar og transkriberer direkte
    state.selectedSpecies = null;
    velgArt.mockClear();
    document.dispatchEvent(new CustomEvent('tale:pointerdown', { detail: { felt: 'art' } }));
    await new Promise((r) => setTimeout(r, 380));
    expect(knapp.dataset.tilstand).toBe('opptak');
    env.feedSpeech();

    document.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, button: 0 }));
    document.dispatchEvent(new CustomEvent('tale:toggle', { detail: { felt: 'art' } }));
    await new Promise((r) => setTimeout(r, 400));

    expect(velgArt).toHaveBeenCalledTimes(1);
    expect(state.selectedSpecies?.taxonName).toBe('nordfirfisle');
    expect(knapp.dataset.tilstand).toBe('klar');
  });

  it('legg beste talesøktreff på indeks 0 med treffprosent i #results, fyller skrivefeltet og skjuler tale-bobla', async () => {
    const fugleListe = [
      { id: 10, taxonId: 10, taxonName: 'kråke', norwegian: 'kråke', nynorsk: 'kråke', scientificName: 'Corvus corone', speciesGroupId: '8', antallFunn: 120000 },
      { id: 11, taxonId: 11, taxonName: 'nøttekråke', norwegian: 'nøttekråke', nynorsk: 'nøttekråke', scientificName: 'Nucifraga caryocatactes', speciesGroupId: '8', antallFunn: 9500 },
      { id: 12, taxonId: 12, taxonName: 'kornkråke', norwegian: 'kornkråke', nynorsk: 'kornkråke', scientificName: 'Corvus frugilegus', speciesGroupId: '8', antallFunn: 14000 },
      { id: 13, taxonId: 13, taxonName: 'blåråke', norwegian: 'blåråke', nynorsk: 'blåråke', scientificName: 'Coracias garrulus', speciesGroupId: '8', antallFunn: 85 },
    ];
    loadOfflineSpeciesMock.mockResolvedValue(fugleListe);

    const env = installWhisperAndRecorderMocks({ delayGetUserMediaMs: 0, transcript: 'kråke' });
    const state = {
      selectedSpeciesGroup: '8',
      currentResults: [],
      activeIndex: -1,
      selectedSpecies: null,
      observations: [],
    };
    const searchEl = document.getElementById('search');
    const resultsEl = document.getElementById('results');
    const velgArt = vi.fn((item) => {
      state.selectedSpecies = item;
    });
    const visResultater = vi.fn(() => {
      resultsEl.innerHTML = '';
      state.currentResults.forEach((item, idx) => {
        resultsEl.appendChild(buildSpeciesResultItem(item, idx === state.activeIndex, () => {}));
      });
    });
    const oppdaterSkjema = vi.fn();

    initTale({
      state,
      dom: {
        input: searchEl,
        placeInput: document.getElementById('place'),
        resultsEl,
        countInput: document.getElementById('count'),
      },
      getSpeciesGroup: () => '8',
      velgArt,
      visResultater,
      oppdaterSkjema,
    });

    const knapp = document.querySelector('.tale-knapp[data-tale-felt="art"]');
    const boble = document.getElementById('tale-boble');

    knapp.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
    knapp.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, button: 0 }));
    knapp.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 20));
    env.feedSpeech();
    knapp.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
    knapp.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, button: 0 }));
    knapp.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 400));

    expect(boble.hidden).toBe(true);
    expect(state.voiceConfirmPending).toBe(true);
    expect(searchEl.dataset.voiceConfirmPending).toBe('true');
    expect(searchEl.value).toBe('kråke');
    expect(state.selectedSpecies?.taxonName).toBe('kråke');
    expect(state.activeIndex).toBe(0);
    expect(state.currentResults.length).toBeGreaterThan(1);
    expect(state.currentResults[0]?.taxonName).toBe('kråke');
    expect(state.currentResults[0]?._taleConfidence).toBeGreaterThanOrEqual(
      state.currentResults[1]?._taleConfidence
    );

    const renderedItems = resultsEl.querySelectorAll('.result-item');
    expect(renderedItems.length).toBe(state.currentResults.length);
    const firstConf = renderedItems[0].querySelector('.result-confidence');
    expect(firstConf?.textContent).toMatch(/^\d+%$/);

    // Sjekk òg at sjeldanheitsmerke (.species-rarity-badge) framleis står sist etter treffprosenten
    const rareWithConf = buildSpeciesResultItem(
      { taxonId: 13, taxonName: 'blåråke', scientificName: 'Coracias garrulus', antallFunn: 85, _taleConfidence: 48 },
      false,
      () => {}
    );
    const confEl = rareWithConf.querySelector('.result-confidence');
    const badgeEl = rareWithConf.querySelector('.species-rarity-badge');
    expect(confEl?.textContent).toBe('48%');
    expect(confEl?.nextElementSibling).toBe(badgeEl);
    expect(rareWithConf.lastElementChild).toBe(badgeEl);

    loadOfflineSpeciesMock.mockReset();
    loadOfflineSpeciesMock.mockResolvedValue([]);
  });

  it('opnar { audio: true } direkte ved kvart opptak, stoppar spora etter post-roll og held ikkje varm straum', async () => {
    const env = installWhisperAndRecorderMocks({ delayGetUserMediaMs: 0, transcript: 'kråke' });
    loadOfflineSpeciesMock.mockResolvedValue([
      { id: 10, taxonId: 10, taxonName: 'kråke', norwegian: 'kråke', speciesGroupId: '8', antallFunn: 120000 },
    ]);
    const state = { selectedSpeciesGroup: '8', currentResults: [], activeIndex: -1, selectedSpecies: null, observations: [] };

    const handle = initTale({
      state,
      dom: { input: document.getElementById('search'), placeInput: document.getElementById('place'), resultsEl: document.getElementById('results') },
      getSpeciesGroup: () => '8',
      postRollMs: 20,
      visResultater: vi.fn(),
      oppdaterSkjema: vi.fn(),
    });

    // Opnar ikkje mikrofon før brukaren trykkjer
    expect(env.getCalls()).toBe(0);
    expect(handle.hasWarmStream).toBeUndefined();

    // visibilitychange === 'visible' skal heller ikkje opna mikrofonen
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    await new Promise((r) => setTimeout(r, 15));
    expect(env.getCalls()).toBe(0);

    const knapp = document.querySelector('.tale-knapp[data-tale-felt="art"]');
    // 1. opptak
    knapp.click();
    await new Promise((r) => setTimeout(r, 15));
    env.feedSpeech();
    knapp.click();
    await new Promise((r) => setTimeout(r, 50));

    expect(env.getCalls()).toBe(1);
    expect(trackStopSpy).toHaveBeenCalledTimes(1);
    const diag1 = JSON.parse(store[WHISPER_REC_DIAG_KEY]);
    expect('micWarm' in diag1).toBe(false);
    expect('micState' in diag1).toBe(false);
    expect(diag1.rawDurationMs).toBeGreaterThan(0);

    // Verifiser at det IKKE er lagt til 200 ms (3200 nullar) kunstig padding rundt lyden
    const firstAudio = env.workerMessages.find((m) => m.type === 'transcribe')?.audio;
    expect(firstAudio).toBeInstanceOf(Float32Array);
    expect(Math.abs(firstAudio[1])).toBeGreaterThan(0.01);
    expect(Math.abs(firstAudio[firstAudio.length - 2])).toBeGreaterThan(0.01);

    // 2. opptak: hentar fersk straum og stoppar han att etter post-roll
    knapp.click();
    await new Promise((r) => setTimeout(r, 15));
    env.feedSpeech();
    knapp.click();
    await new Promise((r) => setTimeout(r, 50));

    expect(env.getCalls()).toBe(2);
    expect(trackStopSpy).toHaveBeenCalledTimes(2);

    handle.destroy();
    loadOfflineSpeciesMock.mockReset();
    loadOfflineSpeciesMock.mockResolvedValue([]);
  });

  it('oppdaterer UI til «Tolkar…» med det same ved stopp, ventar 350 ms post-roll og avbryt reint ved nytt opptak', async () => {
    const env = installWhisperAndRecorderMocks({ delayGetUserMediaMs: 0, transcript: 'kråke' });
    loadOfflineSpeciesMock.mockResolvedValue([
      { id: 10, taxonId: 10, taxonName: 'kråke', norwegian: 'kråke', speciesGroupId: '8', antallFunn: 120000 },
    ]);
    const state = { selectedSpeciesGroup: '8', currentResults: [], activeIndex: -1, selectedSpecies: null, observations: [] };

    const handle = initTale({
      state,
      dom: { input: document.getElementById('search'), placeInput: document.getElementById('place'), resultsEl: document.getElementById('results') },
      getSpeciesGroup: () => '8',
      visResultater: vi.fn(),
      oppdaterSkjema: vi.fn(),
    });

    const knapp = document.querySelector('.tale-knapp[data-tale-felt="art"]');
    const boble = document.getElementById('tale-boble');

    // Start opptak #1
    knapp.click();
    await new Promise((r) => setTimeout(r, 15));
    env.feedSpeech();

    // Stopp opptak #1 -> UI skal bli «tenker» / «Tolkar…» umiddelbart, men transcribe skal IKKE ha gått føre 350 ms
    knapp.click();
    expect(knapp.dataset.tilstand).toBe('tenker');
    expect(boble.textContent).toContain('Tolkar');
    await new Promise((r) => setTimeout(r, 120));
    expect(env.workerMessages.filter((m) => m.type === 'transcribe').length).toBe(0);

    // Start opptak #2 midt i post-roll -> skal avbryta post-roll #1 reint utan å senda til Whisper
    knapp.click();
    await new Promise((r) => setTimeout(r, 20));
    expect(knapp.dataset.tilstand).toBe('opptak');
    await new Promise((r) => setTimeout(r, 300));
    expect(env.workerMessages.filter((m) => m.type === 'transcribe').length).toBe(0);

    // Stopp opptak #2 og vent ut dei fulle 350 ms -> berre éin transkripsjon blir køyrd
    env.feedSpeech();
    knapp.click();
    expect(knapp.dataset.tilstand).toBe('tenker');
    await new Promise((r) => setTimeout(r, 400));
    expect(env.workerMessages.filter((m) => m.type === 'transcribe').length).toBe(1);

    handle.destroy();
    loadOfflineSpeciesMock.mockReset();
    loadOfflineSpeciesMock.mockResolvedValue([]);
  });

  it('viser reelt lydnivå i #tale-boble og sender tale:level-hending under NB-Whisper-opptak', async () => {
    const env = installWhisperAndRecorderMocks({ delayGetUserMediaMs: 0, transcript: 'kråke' });
    loadOfflineSpeciesMock.mockResolvedValue([
      { id: 10, taxonId: 10, taxonName: 'kråke', norwegian: 'kråke', speciesGroupId: '8', antallFunn: 120000 },
    ]);
    const state = { selectedSpeciesGroup: '8', currentResults: [], activeIndex: -1, selectedSpecies: null, observations: [] };
    const levels = [];
    const onLevelEvent = (e) => levels.push(e.detail?.level);
    document.addEventListener('tale:level', onLevelEvent);

    const handle = initTale({
      state,
      dom: { input: document.getElementById('search'), placeInput: document.getElementById('place'), resultsEl: document.getElementById('results') },
      getSpeciesGroup: () => '8',
      postRollMs: 20,
      visResultater: vi.fn(),
      oppdaterSkjema: vi.fn(),
    });

    const knapp = document.querySelector('.tale-knapp[data-tale-felt="art"]');
    const boble = document.getElementById('tale-boble');

    knapp.click();
    await new Promise((r) => setTimeout(r, 15));

    // Nivåindikator skal finnast i bobla med 0 før lyd kjem
    const spor = boble.querySelector('.tale-niva-spor');
    expect(spor).toBeTruthy();
    expect(Number(spor.dataset.audioLevel)).toBe(0);

    // Mat reell tale inn -> indikatoren og tale:level skal stiga
    env.feedSpeech();
    expect(Number(spor.dataset.audioLevel)).toBeGreaterThan(0.2);
    expect(levels.some((v) => v > 0.2)).toBe(true);

    knapp.click();
    await new Promise((r) => setTimeout(r, 60));
    expect(levels[levels.length - 1]).toBe(0);

    document.removeEventListener('tale:level', onLevelEvent);
    handle.destroy();
    loadOfflineSpeciesMock.mockReset();
    loadOfflineSpeciesMock.mockResolvedValue([]);
  });
});

describe('initTale — aktiv stadfesting i resultatlista før talelæring', () => {
  const store = {};

  function setupTestEnv() {
    for (const k of Object.keys(store)) delete store[k];
    store.app_language_v1 = 'nn';
    searchOfflineSpeciesMock.mockReset();
    loadOfflineSpeciesMock.mockReset();
    loadOfflineSpeciesMock.mockResolvedValue([
      { id: 1001, taxonId: 1001, taxonName: 'havørn', norwegian: 'havørn', nynorsk: 'havørn', scientificName: 'Haliaeetus albicilla', speciesGroupId: '8', antallFunn: 45000 },
      { id: 1002, taxonId: 1002, taxonName: 'kongeørn', norwegian: 'kongeørn', nynorsk: 'kongeørn', scientificName: 'Aquila chrysaetos', speciesGroupId: '8', antallFunn: 12000 },
      { id: 1003, taxonId: 1003, taxonName: 'kråke', norwegian: 'kråke', nynorsk: 'kråke', scientificName: 'Corvus cornix', speciesGroupId: '8', antallFunn: 120000 },
    ]);

    vi.stubGlobal('localStorage', {
      getItem: vi.fn((key) => store[key] ?? null),
      setItem: vi.fn((key, value) => { store[key] = String(value); }),
      removeItem: vi.fn((key) => { delete store[key]; }),
    });

    document.body.innerHTML = `
      <div id="tale-boble" class="tale-boble" hidden></div>
      <div class="input-wrap"><input type="text" id="place" value="Hiskjo" /></div>
      <div class="input-wrap tale-felt-wrap">
        <input type="text" id="search" />
        <button type="button" class="tale-knapp" data-tale-felt="art"></button>
      </div>
      <input type="number" id="count" value="1" />
      <input type="checkbox" id="count-unknown" />
      <select id="age"><option value="">Ukjend</option></select>
      <select id="gender"><option value="">Ukjend</option></select>
      <select id="activity"><option value="23" data-canonical-label="Stasjonær">Stasjonær</option></select>
      <div id="result-count"></div>
      <div id="empty-msg" style="display:none;"></div>
      <div id="results" class="results"></div>
    `;

    let recInstance = null;
    window.SpeechRecognition = class MockSpeechRecognition {
      constructor() { recInstance = this; }
      start() { this.onstart?.(); }
      stop() {}
    };

    const dom = {
      input: document.getElementById('search'),
      placeInput: document.getElementById('place'),
      resultsEl: document.getElementById('results'),
      resultCount: document.getElementById('result-count'),
      emptyMsgEl: document.getElementById('empty-msg'),
      countInput: document.getElementById('count'),
      countUnknownCheckbox: document.getElementById('count-unknown'),
      ageSelect: document.getElementById('age'),
      genderSelect: document.getElementById('gender'),
      activitySelect: document.getElementById('activity'),
    };
    const callbacks = {
      updateSectionStates: vi.fn(),
      updateStatus: vi.fn(),
      getSpeciesGroup: () => '8',
      getSpeciesGroups: () => ['8'],
    };
    const state = {
      selectedSpeciesGroup: '8',
      currentResults: [],
      activeIndex: -1,
      selectedSpecies: null,
      observations: [],
      _callbacks: callbacks,
    };

    const handle = initTale({
      state,
      dom,
      getSpeciesGroup: () => '8',
      visResultater: () => renderResults(state, dom),
      oppdaterSkjema: callbacks.updateSectionStates,
      velgArt: (item, opts = {}) => {
        if (!item) return;
        if (opts?.preserveResults) {
          const idx = state.activeIndex >= 0 ? state.activeIndex : 0;
          chooseItem(idx, state, dom, callbacks, { preserveResults: true, item });
        } else {
          state.currentResults = [item];
          state.activeIndex = 0;
          chooseItem(0, state, dom, callbacks);
        }
      },
    });

    const say = async (transcript) => {
      document.querySelector('.tale-knapp[data-tale-felt="art"]').click();
      recInstance.onresult({ results: [Object.assign([{ transcript }], { isFinal: true })] });
      await new Promise((r) => setTimeout(r, 25));
    };

    return { state, dom, callbacks, say, handle };
  }

  afterEach(() => {
    delete window.SpeechRecognition;
    delete window.webkitSpeechRecognition;
    loadOfflineSpeciesMock.mockReset();
    loadOfflineSpeciesMock.mockResolvedValue([]);
    vi.unstubAllGlobals();
  });

  it('lagrar berre gjenkjend art når brukaren aktivt trykkjer på art i resultatlista', async () => {
    const { dom, say, handle } = setupTestEnv();

    await say('harde ørn');
    // Sjølv om toppforslaget blir førehandsvalt i feltet, skal ingenting vera lagra før brukaren trykkjer i lista
    expect(getLocalLearnedPairs()).toEqual([]);
    const rows = dom.resultsEl.querySelectorAll('.result-item');
    expect(rows.length).toBeGreaterThan(0);

    // Trykk på art i resultatlista -> no skal paret bli lagra
    rows[0].click();
    const pairs = getLocalLearnedPairs();
    expect(pairs).toHaveLength(1);
    expect(pairs[0].rawNormalized).toBe('harde ørn');
    expect(pairs[0].speciesName.toLowerCase()).toBe('havørn');

    handle.destroy();
  });

  it('lagrar ikkje ved talekommandoar, Enter/stadfesting utan trykk i lista eller ved etterfølgjande manuelt søk', async () => {
    const { state, dom, callbacks, say, handle } = setupTestEnv();

    // 1. Talekommando med modifikator (auto-valt utan listetrykk) -> aldri lagra
    await say('to harde ørn');
    expect(state.selectedSpecies?.taxonName).toBe('havørn');
    expect(getLocalLearnedPairs()).toEqual([]);

    // 2. Talesøk der brukaren trykkjer Enter utan å klikka i lista -> aldri lagra
    await say('harde ørn');
    expect(getLocalLearnedPairs()).toEqual([]);
    chooseItem(0, state, dom, callbacks); // simulert Enter-val utan confirmedFromList
    expect(getLocalLearnedPairs()).toEqual([]);

    // 3. Talesøk etterfølgt av skjul/registrering -> aldri lagra, heller ikkje ved neste manuelle søk
    await say('harde ørn');
    document.dispatchEvent(new CustomEvent('tale:skjul-forslag'));
    searchOfflineSpeciesMock.mockResolvedValue([
      { id: 1003, taxonId: 1003, taxonName: 'kråke', norwegian: 'kråke', nynorsk: 'kråke', scientificName: 'Corvus cornix', speciesGroupId: '8', antallFunn: 120000 },
    ]);
    await fetchResults('kråke', state, dom, callbacks);
    dom.resultsEl.querySelector('.result-item')?.click();
    expect(getLocalLearnedPairs()).toEqual([]);

    // 4. Talesøk der brukaren redigerer søkjefeltet manuelt og trykkjer på eit manuelt treff -> aldri lagra
    await say('harde ørn');
    dom.input.value = 'kråke';
    dom.input.dispatchEvent(new Event('input', { bubbles: true }));
    await fetchResults('kråke', state, dom, callbacks);
    dom.resultsEl.querySelector('.result-item')?.click();
    expect(getLocalLearnedPairs()).toEqual([]);

    // 5. Talesøk utan treff etterfølgt av manuelt søk og trykk i lista -> aldri lagra
    await say('heilt ukjent tullord');
    await fetchResults('kråke', state, dom, callbacks);
    dom.resultsEl.querySelector('.result-item')?.click();
    expect(getLocalLearnedPairs()).toEqual([]);

    // 6. Talesøk etterfølgt av observation:committed (aktivitetsknapp utan listetrykk) -> aldri lagra
    await say('harde ørn');
    document.dispatchEvent(new CustomEvent('observation:committed'));
    await fetchResults('kråke', state, dom, callbacks);
    dom.resultsEl.querySelector('.result-item')?.click();
    expect(getLocalLearnedPairs()).toEqual([]);

    handle.destroy();
  });
});

describe('Fleirgruppe-talesøk på tvers av avhuka artsgrupper (pattedyr, karplantar og fuglar)', () => {
  const store = {};

  const FUGL_LISTE = [
    { id: 101, taxonId: 101, taxonName: 'blåmeis', norwegian: 'blåmeis', nynorsk: 'blåmeis', scientificName: 'Cyanistes caeruleus', speciesGroupId: '8', antallFunn: 450000 },
    { id: 102, taxonId: 102, taxonName: 'kjøttmeis', norwegian: 'kjøttmeis', nynorsk: 'kjøttmeis', scientificName: 'Parus major', speciesGroupId: '8', antallFunn: 520000 },
  ];
  const PATTEDYR_LISTE = [
    { id: 201, taxonId: 201, taxonName: 'rødrev', norwegian: 'rødrev', nynorsk: 'raudrev', scientificName: 'Vulpes vulpes', speciesGroupId: '11', antallFunn: 85000 },
    { id: 202, taxonId: 202, taxonName: 'elg', norwegian: 'elg', nynorsk: 'elg', scientificName: 'Alces alces', speciesGroupId: '11', antallFunn: 120000 },
  ];
  const KARPLANTER_LISTE = [
    { id: 301, taxonId: 301, taxonName: 'blåbær', norwegian: 'blåbær', nynorsk: 'blåbær', scientificName: 'Vaccinium myrtillus', speciesGroupId: '1', antallFunn: 95000 },
    { id: 302, taxonId: 302, taxonName: 'bjørk', norwegian: 'bjørk', nynorsk: 'bjørk', scientificName: 'Betula pubescens', speciesGroupId: '1', antallFunn: 110000 },
  ];
  const AMFIBIE_LISTE = [
    { id: 401, taxonId: 401, taxonName: 'nordfirfisle', norwegian: 'nordfirfisle', nynorsk: 'nordfirfisle', scientificName: 'Zootoca vivipara', speciesGroupId: '9', antallFunn: 42000 },
  ];

  const ENABLED_GROUPS = [
    { id: '8', nameNb: 'Fugler', nameNn: 'Fuglar', icon: '🦉', speciesFile: null },
    { id: '11', nameNb: 'Pattedyr', nameNn: 'Pattedyr', icon: '🦌', speciesFile: 'arter_11.json', voiceSeedNames: ['rødrev', 'elg'] },
    { id: '1', nameNb: 'Karplanter', nameNn: 'Karplantar', icon: '🌿', speciesFile: 'arter_1.json', voiceSeedNames: ['blåbær', 'bjørk'] },
    { id: '9', nameNb: 'Amfibier og reptiler', nameNn: 'Amfibium og reptil', icon: '🐸', speciesFile: 'arter_9.json', voiceSeedNames: ['nordfirfisle'] },
  ];

  function setupOfflineDataMocks() {
    loadOfflineSpeciesMock.mockReset();
    loadOfflineSpeciesMock.mockResolvedValue(FUGL_LISTE);
    loadOfflineGroupSpeciesMock.mockReset();
    loadOfflineGroupSpeciesMock.mockImplementation(async (gid) => {
      if (String(gid) === '11') return PATTEDYR_LISTE;
      if (String(gid) === '1') return KARPLANTER_LISTE;
      if (String(gid) === '9') return AMFIBIE_LISTE;
      return [];
    });
    searchOfflineSpeciesMock.mockReset();
    searchOfflineSpeciesMock.mockResolvedValue([]);
  }

  beforeEach(() => {
    for (const k of Object.keys(store)) delete store[k];
    store.app_language_v1 = 'nn';
    setupOfflineDataMocks();
    vi.stubGlobal('localStorage', {
      getItem: vi.fn((key) => store[key] ?? null),
      setItem: vi.fn((key, value) => { store[key] = String(value); }),
      removeItem: vi.fn((key) => { delete store[key]; }),
    });
  });

  afterEach(async () => {
    await terminateWhisperWorker();
    _setWhisperWorkerFactoryForTests(null);
    delete window.SpeechRecognition;
    delete window.webkitSpeechRecognition;
    loadOfflineSpeciesMock.mockReset();
    loadOfflineSpeciesMock.mockResolvedValue([]);
    loadOfflineGroupSpeciesMock.mockReset();
    loadOfflineGroupSpeciesMock.mockResolvedValue([]);
    vi.unstubAllGlobals();
  });

  it('sokArterForGrupper finn artar i alle avhuka grupper, utelukkar ikkje-valde grupper og merkjer med gruppeikon utan nettverkskall', async () => {
    const fetchSpy = vi.fn(async () => { throw new Error('Skal ikkje kalla nettverk'); });
    vi.stubGlobal('fetch', fetchSpy);
    store.network_mode_v1 = 'offline';

    const valdeGrupper = ['11', '1', '8'];
    const opts = { enabledSpeciesGroups: ENABLED_GROUPS, preferredGroup: '8', month: 6 };

    const revRes = await sokArterForGrupper(['raudrev'], valdeGrupper, 'nn', opts);
    expect(revRes.treff[0]?.taxonName).toBe('rødrev');
    expect(revRes.treff[0]?.speciesGroupId).toBe('11');
    expect(revRes.treff[0]?._showGroupIcon).toBe(true);
    expect(revRes.treff[0]?._groupIcon).toBe('🦌');

    const planteRes = await sokArterForGrupper(['blåbær'], valdeGrupper, 'nn', opts);
    expect(planteRes.treff[0]?.taxonName).toBe('blåbær');
    expect(planteRes.treff[0]?.speciesGroupId).toBe('1');
    expect(planteRes.treff[0]?._showGroupIcon).toBe(true);
    expect(planteRes.treff[0]?._groupIcon).toBe('🌿');

    const fuglRes = await sokArterForGrupper(['blåmeis'], valdeGrupper, 'nn', opts);
    expect(fuglRes.treff[0]?.taxonName).toBe('blåmeis');
    expect(fuglRes.treff[0]?.speciesGroupId).toBe('8');
    expect(fuglRes.treff[0]?._showGroupIcon).toBe(true);
    expect(fuglRes.treff[0]?._groupIcon).toBe('🦉');

    // Gruppe '9' (amfibium og reptil) er IKKE avhuka og skal ikkje gje treff
    const amfibieRes = await sokArterForGrupper(['nordfirfisle'], valdeGrupper, 'nn', opts);
    expect(amfibieRes.treff).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('Web Speech talesøk søkjer i pattedyr, karplantar og fuglar, byter artsgruppe ved val og lagrar talelæring på rett gruppe', async () => {
    store.network_mode_v1 = 'offline';
    document.body.innerHTML = `
      <div id="tale-boble" class="tale-boble" hidden></div>
      <div class="input-wrap"><input type="text" id="place" value="Hiskjo" /></div>
      <div class="input-wrap tale-felt-wrap">
        <input type="text" id="search" />
        <button type="button" class="tale-knapp" data-tale-felt="art"></button>
      </div>
      <input type="number" id="count" value="1" />
      <input type="checkbox" id="count-unknown" />
      <select id="age"><option value="">Ukjend</option></select>
      <select id="gender"><option value="">Ukjend</option></select>
      <select id="activity"><option value="23" data-canonical-label="Stasjonær">Stasjonær</option></select>
      <div id="result-count"></div>
      <div id="empty-msg" style="display:none;"></div>
      <div id="results" class="results"></div>
    `;

    let recInstance = null;
    window.SpeechRecognition = class MockSpeechRecognition {
      constructor() { recInstance = this; }
      start() { this.onstart?.(); }
      stop() {}
    };

    const dom = {
      input: document.getElementById('search'),
      placeInput: document.getElementById('place'),
      resultsEl: document.getElementById('results'),
      resultCount: document.getElementById('result-count'),
      emptyMsgEl: document.getElementById('empty-msg'),
      countInput: document.getElementById('count'),
      countUnknownCheckbox: document.getElementById('count-unknown'),
      ageSelect: document.getElementById('age'),
      genderSelect: document.getElementById('gender'),
      activitySelect: document.getElementById('activity'),
    };
    const onSpeciesGroupSwitch = vi.fn((gid) => { state.selectedSpeciesGroup = gid; });
    const callbacks = {
      updateSectionStates: vi.fn(),
      updateStatus: vi.fn(),
      onSpeciesGroupSwitch,
      getSpeciesGroup: () => state.selectedSpeciesGroup,
      getSpeciesGroups: () => ['11', '1', '8'],
    };
    const state = {
      selectedSpeciesGroup: '8',
      enabledSpeciesGroups: ENABLED_GROUPS,
      groupMeta: ENABLED_GROUPS[0],
      currentResults: [],
      activeIndex: -1,
      selectedSpecies: null,
      observations: [
        {
          placeName: 'Hiskjo',
          speciesGroupId: '11',
          species: { ...PATTEDYR_LISTE[0] },
          count: 1,
        },
      ],
      _callbacks: callbacks,
    };

    const handle = initTale({
      state,
      dom,
      getSpeciesGroup: () => state.selectedSpeciesGroup,
      getSpeciesGroups: () => ['11', '1', '8'],
      speciesGroupMeta: () => ENABLED_GROUPS.find((g) => g.id === state.selectedSpeciesGroup) || null,
      visResultater: () => renderResults(state, dom),
      oppdaterSkjema: callbacks.updateSectionStates,
      lagreListe: vi.fn(),
      visListe: vi.fn(),
      varsle: vi.fn(),
      velgArt: (item, opts = {}) => {
        if (!item) return;
        if (opts?.preserveResults) {
          const idx = state.activeIndex >= 0 ? state.activeIndex : 0;
          chooseItem(idx, state, dom, callbacks, { preserveResults: true, item });
        } else {
          state.currentResults = [item];
          state.activeIndex = 0;
          chooseItem(0, state, dom, callbacks);
        }
      },
    });

    const say = async (transcript) => {
      document.querySelector('.tale-knapp[data-tale-felt="art"]').click();
      recInstance.onresult({ results: [Object.assign([{ transcript }], { isFinal: true })] });
      await new Promise((r) => setTimeout(r, 30));
    };

    // 1. Pattedyr med liten feilhøyring (brukar trykkjer i lista -> talelæring lagrast under gruppe '11')
    await say('raudref');
    expect(state.selectedSpecies?.taxonName).toBe('rødrev');
    expect(onSpeciesGroupSwitch).toHaveBeenCalledWith('11', expect.objectContaining({ taxonName: 'rødrev', speciesGroupId: '11' }));
    expect(dom.resultsEl.querySelector('.result-group-icon')?.textContent).toBe('🦌');

    dom.resultsEl.querySelector('.result-item')?.click();
    const pairs = getLocalLearnedPairs();
    expect(pairs).toHaveLength(1);
    expect(pairs[0].taxonGroup).toBe('11');
    expect(pairs[0].speciesName.toLowerCase()).toBe('rødrev');

    // 2. Karplante (skal byta aktiv artsgruppe til '1')
    await say('blåbær');
    expect(state.selectedSpecies?.taxonName).toBe('blåbær');
    expect(state.selectedSpeciesGroup).toBe('1');
    expect(dom.resultsEl.querySelector('.result-group-icon')?.textContent).toBe('🌿');

    // 3. Fugl (skal byta aktiv artsgruppe til '8')
    await say('blåmeis');
    expect(state.selectedSpecies?.taxonName).toBe('blåmeis');
    expect(state.selectedSpeciesGroup).toBe('8');
    expect(dom.resultsEl.querySelector('.result-group-icon')?.textContent).toBe('🦉');

    // 4. Talekommando frå fuglesida mot eksisterande pattedyr-rad («legg til to rødrev»)
    await say('legg til to rødrev');
    expect(state.observations[0].count).toBe(3);

    // 5. Ikkje-avhuka gruppe ('9') skal ikkje gje treff
    await say('nordfirfisle');
    expect(state.currentResults).toEqual([]);

    handle.destroy();
  });

  it('NB-Whisper offline søkjer i valde grupper og byggjer balansert prompt (utan fuglenamn når fugl ikkje er avhuka)', async () => {
    document.body.innerHTML = `
      <div id="tale-boble" class="tale-boble" hidden></div>
      <div class="input-wrap"><input type="text" id="place" value="Hiskjo" /></div>
      <div class="input-wrap tale-felt-wrap">
        <input type="text" id="search" />
        <button type="button" class="tale-knapp" data-tale-felt="art"></button>
      </div>
      <div id="results" class="results"></div>
    `;

    const fetchSpy = vi.fn(async () => { throw new Error('Offline'); });
    vi.stubGlobal('fetch', fetchSpy);
    store.network_mode_v1 = 'offline';
    store[WHISPER_STORAGE_KEY] = JSON.stringify({
      ready: true,
      modelId: WHISPER_MODEL_ID,
      device: 'wasm',
      dtype: 'q8',
      downloadedAt: new Date().toISOString(),
    });

    const capturedPrompts = [];
    let nextTranscript = 'blåbær';

    class MultiGroupMockWorker {
      constructor() { this.listeners = new Set(); }
      addEventListener(type, fn) { if (type === 'message') this.listeners.add(fn); }
      removeEventListener(type, fn) { if (type === 'message') this.listeners.delete(fn); }
      emit(data) { for (const fn of this.listeners) fn({ data }); }
      postMessage(msg) {
        if (msg.type === 'preload') {
          queueMicrotask(() => this.emit({ type: 'ready', id: msg.id, device: 'wasm', dtype: 'q8' }));
        } else if (msg.type === 'transcribe') {
          capturedPrompts.push(String(msg.options?.initial_prompt || ''));
          const text = nextTranscript;
          queueMicrotask(() => this.emit({ type: 'transcript', id: msg.id, text, device: 'wasm', dtype: 'q8', durationMs: 42 }));
        } else if (msg.type === 'unload') {
          queueMicrotask(() => this.emit({ type: 'unloaded', id: msg.id }));
        }
      }
      terminate() {}
    }
    _setWhisperWorkerFactoryForTests(() => new MultiGroupMockWorker());

    let audioProcessCb = null;
    class FakeAudioContext {
      constructor() { this.sampleRate = 16000; this.state = 'running'; this.destination = {}; }
      resume() { return Promise.resolve(); }
      createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
      createScriptProcessor() {
        const node = {
          connect() {},
          disconnect() {},
          set onaudioprocess(fn) { audioProcessCb = fn; },
          get onaudioprocess() { return audioProcessCb; },
        };
        return node;
      }
      close() { return Promise.resolve(); }
    }
    vi.stubGlobal('AudioContext', FakeAudioContext);
    vi.stubGlobal('navigator', {
      onLine: false,
      mediaDevices: {
        getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop() {}, readyState: 'live', label: 'Mikrofon' }] })),
      },
    });

    const feedSpeech = () => {
      if (!audioProcessCb) return;
      const samples = new Float32Array(8192);
      for (let i = 0; i < samples.length; i += 1) samples[i] = 0.25 * Math.sin(i / 8);
      audioProcessCb({ inputBuffer: { getChannelData: () => samples } });
    };

    let activeCheckedGroups = ['11', '1', '8'];
    const state = {
      selectedSpeciesGroup: '8',
      enabledSpeciesGroups: ENABLED_GROUPS,
      groupMeta: ENABLED_GROUPS[0],
      currentResults: [],
      activeIndex: -1,
      selectedSpecies: null,
      observations: [],
    };
    const velgArt = vi.fn((item) => { state.selectedSpecies = item; });

    const handle = initTale({
      state,
      dom: {
        input: document.getElementById('search'),
        placeInput: document.getElementById('place'),
        resultsEl: document.getElementById('results'),
      },
      postRollMs: 0,
      getSpeciesGroup: () => state.selectedSpeciesGroup,
      getSpeciesGroups: () => activeCheckedGroups,
      speciesGroupMeta: () => ENABLED_GROUPS.find((g) => g.id === state.selectedSpeciesGroup) || null,
      velgArt,
      visResultater: vi.fn(),
      oppdaterSkjema: vi.fn(),
    });

    const knapp = document.querySelector('.tale-knapp[data-tale-felt="art"]');
    const recordOnce = async (transcript) => {
      nextTranscript = transcript;
      knapp.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
      knapp.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, button: 0 }));
      await new Promise((r) => setTimeout(r, 20));
      feedSpeech();
      knapp.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
      knapp.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, button: 0 }));
      await new Promise((r) => setTimeout(r, 60));
    };

    // 1. Pattedyr + karplantar + fuglar avhuka -> finn karplante offline og prompt inneheld alle tre grupper
    await recordOnce('blåbær');
    expect(state.selectedSpecies?.taxonName).toBe('blåbær');
    expect(state.selectedSpecies?.speciesGroupId).toBe('1');
    expect(state.selectedSpecies?._showGroupIcon).toBe(true);
    expect(capturedPrompts[0]).toContain('pattedyr, karplantar, fuglar');
    expect(capturedPrompts[0]).toContain('rødrev');
    expect(capturedPrompts[0]).toContain('blåbær');

    // 2. Berre pattedyr + karplantar avhuka (fuglar fjerna) -> ingen fuglenamn i prompt og «kjøttmeis» blir ikkje funnen
    activeCheckedGroups = ['11', '1'];
    state.selectedSpecies = null;
    await recordOnce('kjøttmeis');
    expect(state.selectedSpecies).toBeNull();
    expect(capturedPrompts[1]).toContain('pattedyr, karplantar');
    expect(capturedPrompts[1]).not.toContain('kjøttmeis');
    expect(capturedPrompts[1]).not.toContain('lauvsongar');
    expect(fetchSpy).not.toHaveBeenCalled();

    handle.destroy();
  });
});


