import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const searchOfflineSpeciesMock = vi.fn();

vi.mock('../../public/js/species_offline.js?v=v1.75.5', () => ({
  searchOfflineSpecies: searchOfflineSpeciesMock,
}));

const { genererTaleSoketermer, sokArtOgUnderartLokalt, initTale } = await import('../../public/js/tale.js');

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
