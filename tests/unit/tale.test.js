import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../../public/js/species_offline.js', () => ({ searchOfflineSpecies: vi.fn() }));
vi.mock('../../public/js/api.js', () => ({ fetchAoSites: vi.fn() }));
vi.mock('../../public/js/location.js', () => ({ mergeAoSitesWithPrivateCache: (s) => s }));

const { velgLokalitet, velgAktivitet, naermesteLokalitet, finnObsAaOke, initTale } = await import('../../public/js/tale.js');

describe('velgLokalitet', () => {
  const res = [{ value: 'Solheimsviken nord' }, { value: 'Solheimsviken' }, { value: 'Nordnes' }];
  it('foretrekker eksakt treff', () => {
    expect(velgLokalitet('solheimsviken', res).value).toBe('Solheimsviken');
  });
  it('faller tilbake på første (nærmeste)', () => {
    expect(velgLokalitet('Nygårdsparken', res).value).toBe('Solheimsviken nord');
  });
  it('null uten treff', () => {
    expect(velgLokalitet('x', [])).toBeNull();
  });
});

describe('velgAktivitet', () => {
  const opts = ['', 'Stasjonær', 'Næringssøkende', 'Overflygende'].map(t => ({ value: t ? t : '', textContent: t || 'Ikke oppgitt' }));
  it('matcher uavhengig av store bokstaver', () => {
    expect(velgAktivitet('næringssøkende', opts).textContent).toBe('Næringssøkende');
  });
  it('null for ukjent aktivitet', () => {
    expect(velgAktivitet('danser', opts)).toBeNull();
  });
});

describe('naermesteLokalitet', () => {
  it('velger kortest avstand', () => {
    const pos = { lat: 60.38, lon: 5.33 };
    const sites = [
      { name: 'Langt unna', lat: 60.5, lon: 5.5 },
      { name: 'Nær', lat: 60.3801, lon: 5.3301 },
      { name: 'Uten koordinater' },
    ];
    expect(naermesteLokalitet(pos, sites).site.name).toBe('Nær');
  });
  it('null uten lokaliteter', () => {
    expect(naermesteLokalitet({ lat: 1, lon: 1 }, [])).toBeNull();
  });
});

describe('finnObsAaOke', () => {
  const g = (placeName, activity, count, sentTs) => ({ species: { taxonName: 'gråmåke' }, placeName, activity, count, sentTs });
  it('én rad på stedet → den økes', () => {
    const obs = [g('Nordnes', 'Stasjonær', 1), g('Solheimsviken', 'Næringssøkende', 4), g('Solheimsviken', 'Overflygende', 2, 123)];
    expect(finnObsAaOke(obs, 'Gråmåke', 'solheimsviken').obs.count).toBe(4);
  });
  it('to rader med ulik aktivitet uten aktivitet sagt → tvetydig', () => {
    const obs = [g('Solheimsviken', 'Næringssøkende', 4), g('Solheimsviken', 'Overflygende', 2)];
    expect(finnObsAaOke(obs, 'gråmåke', 'Solheimsviken').tvetydig).toEqual(['Næringssøkende', 'Overflygende']);
  });
  it('to rader, aktivitet sagt → riktig rad', () => {
    const obs = [g('Solheimsviken', 'Næringssøkende', 4), g('Solheimsviken', 'Overflygende', 2)];
    expect(finnObsAaOke(obs, 'gråmåke', 'Solheimsviken', 'overflygende').obs.count).toBe(2);
  });
  it('ingen rad → ingen', () => {
    expect(finnObsAaOke([g('Nordnes', '', 1)], 'gråmåke', 'Solheimsviken').ingen).toBe(true);
  });
});

describe('initTale (mikrofonknapp i skrivefelt)', () => {
  const store = {};
  beforeEach(() => {
    for (const k of Object.keys(store)) delete store[k];
    vi.stubGlobal('localStorage', {
      getItem: vi.fn((key) => store[key] ?? null),
      setItem: vi.fn((key, value) => { store[key] = String(value); }),
      removeItem: vi.fn((key) => { delete store[key]; }),
    });
    document.body.innerHTML = `
      <div id="tale-boble" class="tale-boble" hidden></div>
      <div class="input-wrap tale-felt-wrap">
        <input type="text" id="place" />
        <button type="button" class="tale-knapp" data-tale-felt="lokasjon"></button>
      </div>
      <div class="input-wrap tale-felt-wrap">
        <input type="text" id="search" />
        <button type="button" class="tale-knapp" data-tale-felt="art"></button>
      </div>
    `;
  });

  it('viser begge mikrofonknappene som standard og gir tilbakemelding uten MediaRecorder', () => {
    initTale({ state: {}, dom: {}, settLokalitet: vi.fn(), registrer: vi.fn(), oppdaterSkjema: vi.fn(), lagre: vi.fn() });
    const knapper = document.querySelectorAll('.tale-knapp');
    expect(knapper.length).toBe(2);
    for (const k of knapper) {
      expect(k.hidden).toBe(false);
      expect(k.closest('.tale-felt-wrap').classList.contains('har-tale-knapp')).toBe(true);
    }
    knapper[0].click();
    const boble = document.getElementById('tale-boble');
    expect(boble.hidden).toBe(false);
    expect(boble.textContent).toContain('støttes ikke');
  });

  it('skjuler mikrofonknappene når taleKommandoer_v1 er skrudd av (0)', () => {
    store.taleKommandoer_v1 = '0';
    initTale({ state: {}, dom: {}, settLokalitet: vi.fn(), registrer: vi.fn(), oppdaterSkjema: vi.fn(), lagre: vi.fn() });
    for (const k of document.querySelectorAll('.tale-knapp')) {
      expect(k.hidden).toBe(true);
      expect(k.closest('.tale-felt-wrap').classList.contains('har-tale-knapp')).toBe(false);
    }
  });

  it('viser tilbakemelding på nynorsk når app_language_v1 er nn', () => {
    store.app_language_v1 = 'nn';
    initTale({ state: {}, dom: {}, settLokalitet: vi.fn(), registrer: vi.fn(), oppdaterSkjema: vi.fn(), lagre: vi.fn() });
    document.querySelector('.tale-knapp').click();
    const boble = document.getElementById('tale-boble');
    expect(boble.hidden).toBe(false);
    expect(boble.textContent).toBe('Mikrofon vert ikkje støtta i denne nettlesaren');
  });
});
