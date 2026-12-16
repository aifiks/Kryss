import { describe, it, expect, beforeEach } from 'vitest';
import {
  DEFAULT_MAMMAL_ACTIVITY_PILLS,
  loadActivityPills,
  saveActivityPills,
} from '../../public/js/storage.js';

describe('aktivitetspills per artsgruppe', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('returnerer de 6 standard-pillene for pattedyr i riktig rekkefølge', () => {
    const pills = loadActivityPills('11');
    expect(pills).toEqual(DEFAULT_MAMMAL_ACTIVITY_PILLS);
    expect(pills.map(p => p.label)).toEqual([
      'Svømmende',
      'Hvilende',
      'Næringssøkende',
      'Drektig hunn',
      'Hunn med unge(r)',
      'Lokkelyd, øvrige lyder',
    ]);
  });

  it('lagrer fugle- og pattedyrpills helt atskilt', () => {
    saveActivityPills([{ label: 'Stasjonær', value: '23' }], '8');
    saveActivityPills([{ label: 'Dvale', value: '60' }, { label: 'Hvilende', value: '86' }], '11');

    expect(loadActivityPills('8')).toEqual([{ label: 'Stasjonær', value: '23' }]);
    expect(loadActivityPills('11')).toEqual([
      { label: 'Dvale', value: '60' },
      { label: 'Hvilende', value: '86' },
    ]);
  });

  it('bruker fallbackPills fra artsgruppe-indeksen for nye grupper med aktivitetar', () => {
    const fiskDefaults = [
      { label: 'Svømmende', value: '57' },
      { label: 'Gyting', value: '82' },
    ];
    expect(loadActivityPills('14', fiskDefaults)).toEqual(fiskDefaults);
    expect(loadActivityPills('1', [])).toEqual([]);
  });
});

import {
  ageDisplayName,
  ageBokmalName,
  genderDisplayName,
  genderBokmalName,
  unitDisplayName,
  unitBokmalName,
  discoveryMethodDisplayName,
  discoveryMethodBokmalName,
  activityDisplayName,
  activityBokmalName,
} from '../../public/js/storage.js';
import { fyllArtsgruppeSkjema } from '../../public/js/gruppe-skjema.js';

describe('nye artsgrupper: omsetjing og 0-aktivitetsskjema', () => {
  it('omset og reverserer stadium, kjønn, einingar, metodar og aktivitetar tapsfritt mellom nynorsk og bokmål', () => {
    expect(genderDisplayName('Tvekjønnet', 'nn')).toBe('Tvikjønna');
    expect(genderBokmalName('Tvikjønna')).toBe('Tvekjønnet');
    expect(genderDisplayName('Arbeider', 'nn')).toBe('Arbeidar');
    expect(genderBokmalName('Arbeidar')).toBe('Arbeider');

    expect(ageDisplayName('Blomstring', 'nn')).toBe('Bløming');
    expect(ageBokmalName('Bløming')).toBe('Blomstring');
    expect(ageDisplayName('Hvilestadium', 'nn')).toBe('Kvilestadium');
    expect(ageBokmalName('Kvilestadium')).toBe('Hvilestadium');

    expect(unitDisplayName('fruktlegemer', 'nn')).toBe('fruktlekamar');
    expect(unitBokmalName('fruktlekamar')).toBe('fruktlegemer');
    expect(unitDisplayName('Planter', 'nn')).toBe('Plantar');
    expect(unitBokmalName('Plantar')).toBe('Planter');

    expect(discoveryMethodDisplayName('Vannhåv', 'nn')).toBe('Vasshåv');
    expect(discoveryMethodBokmalName('Vasshåv')).toBe('Vannhåv');

    expect(activityDisplayName('Frittflygende', 'nn')).toBe('Frittflygande');
    expect(activityBokmalName('Frittflygande')).toBe('Frittflygende');
  });

  it('skjuler aktivitetsfeltet i gruppe-skjema når gruppa har 0 aktivitetar', () => {
    const activityWrap = document.createElement('div');
    const activitySelect = document.createElement('select');
    const ageSelect = document.createElement('select');
    const genderSelect = document.createElement('select');
    const unitSelect = document.createElement('select');
    const unitWrap = document.createElement('div');
    const discoveryMethodSelect = document.createElement('select');
    const discoveryMethodWrap = document.createElement('div');

    fyllArtsgruppeSkjema(
      {
        activities: [],
        stages: [{ value: '38', label: 'Blomstring' }],
        genders: [{ value: '6', label: 'Tvekjønnet' }],
        units: [{ value: '1', label: 'Planter' }],
        discoveryMethods: [],
      },
      {
        activitySelect,
        activityWrap,
        ageSelect,
        genderSelect,
        unitSelect,
        unitWrap,
        discoveryMethodSelect,
        discoveryMethodWrap,
      },
    );

    expect(activityWrap.style.display).toBe('none');
    expect(unitWrap.style.display).toBe('');
    expect(discoveryMethodWrap.style.display).toBe('none');
    expect(Array.from(genderSelect.options).map((o) => o.value)).toContain('Tvekjønnet');
  });

  it('søkjer offline i kompakte artslister for fisk (14) og virvellause dyr (7) med nynorsknamn', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const { searchOfflineGroupSpecies } = await import('../../public/js/species_offline.js');
    const fiskJson = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, '../../public/data/artsgrupper/arter_14.json'), 'utf-8')
    );
    const virvJson = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, '../../public/data/artsgrupper/arter_7.json'), 'utf-8')
    );
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      const s = String(url);
      if (s.includes('arter_14.json')) return { ok: true, json: async () => fiskJson };
      if (s.includes('arter_7.json')) return { ok: true, json: async () => virvJson };
      return { ok: false, json: async () => [] };
    };
    try {
      const fiskTreff = await searchOfflineGroupSpecies('14', 'aure', false, 'nn');
      expect(fiskTreff.length).toBeGreaterThan(0);
      expect(fiskTreff[0].taxonName).toBe('ørret');
      expect(fiskTreff[0].nynorsk).toBe('aure');

      const virvTreff = await searchOfflineGroupSpecies('7', 'neslesommar', false, 'nn');
      expect(virvTreff.length).toBeGreaterThan(0);
      expect(virvTreff[0].taxonName).toBe('neslesommerfugl');
      expect(virvTreff[0].nynorsk).toBe('neslesommarfugl');
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});


