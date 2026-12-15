import { describe, it, expect, beforeEach, vi } from 'vitest';

// Mock localStorage før import av storage-modulen
const store = {};
const localStorageMock = {
  getItem: vi.fn((key) => store[key] ?? null),
  setItem: vi.fn((key, value) => { store[key] = String(value); }),
  removeItem: vi.fn((key) => { delete store[key]; }),
};
vi.stubGlobal('localStorage', localStorageMock);

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const {
  loadMedobs, saveMedobs, defaultCoObservers, saveObservations, loadObservations,
  saveAoDirectAutoClear, loadAoDirectAutoClear, saveNynorskArtsnavn, loadNynorskArtsnavn,
  speciesDisplayName, saveLastKnownPosition, loadLastKnownPosition,
  ACTIVITY_NYNORSK_MAP, activityDisplayName, activityBokmalName,
  genderDisplayName, genderBokmalName, ageDisplayName, ageBokmalName,
  unitDisplayName, unitBokmalName, discoveryMethodDisplayName, discoveryMethodBokmalName,
  saveCurrentPlace, loadCurrentPlace, clearCurrentPlace, isCurrentPlaceCleared,
  isPrivatePlace, resolveCurrentPlaceForSpeciesGroup,
  saveCurrentPrivatePlace, loadCurrentPrivatePlace, clearCurrentPrivatePlace,
  loadLocationSortMode, saveLocationSortMode,
} = await import('../../public/js/storage.js');

// Speiler todayStr() i storage.js — medobs lagres med dagens dato.
function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

beforeEach(() => {
  Object.keys(store).forEach(k => delete store[k]);
  vi.clearAllMocks();
});

describe('loadMedobs', () => {
  it('should return empty array when nothing stored', () => {
    expect(loadMedobs()).toEqual([]);
  });

  it('should return empty array for null value', () => {
    store['medobs_list_v1'] = 'null';
    expect(loadMedobs()).toEqual([]);
  });

  it('should load object format correctly and keep active state same day', () => {
    const list = [
      { name: 'Ola', active: true },
      { name: 'Kari', active: false }
    ];
    store['medobs_list_v1'] = JSON.stringify({ date: todayStr(), list });
    expect(loadMedobs()).toEqual(list);
  });

  it('should deactivate all co-observers on a new day', () => {
    const list = [
      { name: 'Ola', active: true },
      { name: 'Kari', active: true }
    ];
    store['medobs_list_v1'] = JSON.stringify({ date: '2000-01-01', list });
    expect(loadMedobs()).toEqual([
      { name: 'Ola', active: false },
      { name: 'Kari', active: false }
    ]);
  });

  it('should migrate old string format to inactive object format', () => {
    store['medobs_list_v1'] = JSON.stringify(['Ola', 'Kari']);
    expect(loadMedobs()).toEqual([
      { name: 'Ola', active: false },
      { name: 'Kari', active: false }
    ]);
  });

  it('should limit migrated list to 10 entries', () => {
    const old = Array.from({ length: 15 }, (_, i) => `Person${i}`);
    store['medobs_list_v1'] = JSON.stringify(old);
    expect(loadMedobs()).toHaveLength(10);
  });

  it('should return empty array for invalid JSON', () => {
    store['medobs_list_v1'] = '{ugyldig json';
    expect(loadMedobs()).toEqual([]);
  });

  it('should return empty array for non-array value', () => {
    store['medobs_list_v1'] = JSON.stringify('bare en streng');
    expect(loadMedobs()).toEqual([]);
  });
});

describe('saveMedobs', () => {
  it('should save list wrapped with today\'s date', () => {
    const list = [{ name: 'Ola', active: true }];
    saveMedobs(list);
    expect(localStorageMock.setItem).toHaveBeenCalledWith(
      'medobs_list_v1',
      JSON.stringify({ date: todayStr(), list })
    );
  });

  it('should overwrite existing data', () => {
    saveMedobs([{ name: 'Ola', active: true }]);
    saveMedobs([{ name: 'Kari', active: false }]);
    expect(JSON.parse(store['medobs_list_v1']).list).toEqual([
      { name: 'Kari', active: false }
    ]);
  });
});

describe('defaultCoObservers', () => {
  it('should return array of 10 empty strings when no medobs', () => {
    const result = defaultCoObservers();
    expect(result).toHaveLength(10);
    expect(result.every(s => s === '')).toBe(true);
  });

  it('should include only active co-observers', () => {
    store['medobs_list_v1'] = JSON.stringify({ date: todayStr(), list: [
      { name: 'Ola', active: true },
      { name: 'Kari', active: false },
      { name: 'Per', active: true }
    ] });

    const result = defaultCoObservers();
    expect(result[0]).toBe('Ola');
    expect(result[1]).toBe('Per');
    expect(result[2]).toBe('');
    expect(result).toHaveLength(10);
  });

  it('should skip entries without name', () => {
    store['medobs_list_v1'] = JSON.stringify({ date: todayStr(), list: [
      { name: '', active: true },
      { name: 'Ola', active: true },
      { active: true },
      null
    ] });

    const result = defaultCoObservers();
    expect(result[0]).toBe('Ola');
    expect(result[1]).toBe('');
  });

  it('should cap at 10 co-observers', () => {
    const list = Array.from({ length: 12 }, (_, i) => ({ name: `P${i}`, active: true }));
    store['medobs_list_v1'] = JSON.stringify({ date: todayStr(), list });

    const result = defaultCoObservers();
    expect(result).toHaveLength(10);
    expect(result[0]).toBe('P0');
    expect(result[9]).toBe('P9');
  });
});

describe('saveObservations', () => {
  it('should save observations wrapped in versioned payload', () => {
    const obs = [{ species: { taxonName: 'Toppand' }, count: 3 }];
    saveObservations(obs);

    const stored = JSON.parse(store['fugleobservasjoner_v1']);
    expect(stored.version).toBe(1);
    expect(stored.observations).toEqual(obs);
  });

  it('should save empty array', () => {
    saveObservations([]);

    const stored = JSON.parse(store['fugleobservasjoner_v1']);
    expect(stored.version).toBe(1);
    expect(stored.observations).toEqual([]);
  });

  it('should overwrite previous observations', () => {
    saveObservations([{ species: { taxonName: 'Toppand' } }]);
    saveObservations([{ species: { taxonName: 'Stokkand' } }]);

    const stored = JSON.parse(store['fugleobservasjoner_v1']);
    expect(stored.observations).toHaveLength(1);
    expect(stored.observations[0].species.taxonName).toBe('Stokkand');
  });
});

describe('loadAoDirectAutoClear / saveAoDirectAutoClear', () => {
  it('should default to false when nothing stored', () => {
    expect(loadAoDirectAutoClear()).toBe(false);
  });

  it('should round-trip true', () => {
    saveAoDirectAutoClear(true);
    expect(loadAoDirectAutoClear()).toBe(true);
  });

  it('should round-trip false after being true', () => {
    saveAoDirectAutoClear(true);
    saveAoDirectAutoClear(false);
    expect(loadAoDirectAutoClear()).toBe(false);
  });
});

describe('loadNynorskArtsnavn / saveNynorskArtsnavn', () => {
  it('should default to true when nothing stored (nynorsk er hovedspråk)', () => {
    expect(loadNynorskArtsnavn()).toBe(true);
  });

  it('should round-trip true', () => {
    saveNynorskArtsnavn(true);
    expect(loadNynorskArtsnavn()).toBe(true);
  });

  it('should round-trip false after being true', () => {
    saveNynorskArtsnavn(true);
    saveNynorskArtsnavn(false);
    expect(loadNynorskArtsnavn()).toBe(false);
  });
});

describe('speciesDisplayName', () => {
  it('should return empty string for null/undefined species', () => {
    expect(speciesDisplayName(null)).toBe('');
    expect(speciesDisplayName(undefined)).toBe('');
  });

  it('should return bokmål (taxonName) when nynorsk setting is off, even if nynorsk field exists', () => {
    saveNynorskArtsnavn(false);
    expect(speciesDisplayName({ taxonName: 'fiskemåke', nynorsk: 'fiskemåse' })).toBe('fiskemåke');
  });

  it('should return nynorsk when setting is on and species has a nynorsk name', () => {
    saveNynorskArtsnavn(true);
    expect(speciesDisplayName({ taxonName: 'fiskemåke', nynorsk: 'fiskemåse' })).toBe('fiskemåse');
  });

  it('should fall back to bokmål when setting is on but species has no nynorsk name', () => {
    // Typisk et online AO-søkeresultat, som aldri har et nynorsk-felt
    saveNynorskArtsnavn(true);
    expect(speciesDisplayName({ taxonName: 'kjøttmeis' })).toBe('kjøttmeis');
  });

  it('should never leak nynorsk into the underlying taxonName field itself', () => {
    saveNynorskArtsnavn(true);
    const species = { taxonName: 'fiskemåke', nynorsk: 'fiskemåse' };
    speciesDisplayName(species);
    // Kallet må aldri mutere objektet - taxonName er det som til slutt
    // sendes til AO og skal forbli urørt uansett innstilling.
    expect(species.taxonName).toBe('fiskemåke');
  });
});

describe('loadObservations', () => {
  it('should return empty array when nothing stored', () => {
    expect(loadObservations()).toEqual([]);
  });

  it('should load saved observations', () => {
    const obs = [
      { species: { taxonName: 'Toppand' }, count: 3, placeName: 'Østensjøvannet' }
    ];
    saveObservations(obs);
    expect(loadObservations()).toEqual(obs);
  });

  it('should return empty array for invalid JSON', () => {
    store['fugleobservasjoner_v1'] = '{ødelagt';
    expect(loadObservations()).toEqual([]);
  });

  it('should return empty array if payload has no observations array', () => {
    store['fugleobservasjoner_v1'] = JSON.stringify({ version: 1 });
    expect(loadObservations()).toEqual([]);
  });

  it('should return empty array for non-object payload', () => {
    store['fugleobservasjoner_v1'] = JSON.stringify('bare tekst');
    expect(loadObservations()).toEqual([]);
  });

  it('should roundtrip complex observations', () => {
    const obs = [
      {
        species: { taxonName: 'Grågås' },
        count: 12,
        placeName: 'Østensjøvannet',
        timestamp: '2026-01-22T14:00:00Z',
        coObservers: [{ name: 'Ola' }, { name: 'Kari' }],
        comment: 'Kommentar med spesialtegn: æøå'
      },
      {
        species: { taxonName: 'Stokkand' },
        count: 5,
        placeName: 'Sognsvann',
        timestamp: '2026-01-22T15:00:00Z',
        activity: 'Svømmende',
        coObservers: []
      }
    ];
    saveObservations(obs);
    expect(loadObservations()).toEqual(obs);
  });
});

describe('lastKnownPosition', () => {
  it('returnerer null når ingen posisjon er lagret', () => {
    expect(loadLastKnownPosition()).toBeNull();
  });

  it('lagrer og laster gyldig posisjon', () => {
    const ok = saveLastKnownPosition({ lat: 60.3913, lon: 5.3221, accuracy: 8 });
    expect(ok).toBe(true);
    const loaded = loadLastKnownPosition();
    expect(loaded).not.toBeNull();
    expect(loaded.lat).toBe(60.3913);
    expect(loaded.lon).toBe(5.3221);
    expect(loaded.accuracy).toBe(8);
  });

  it('lagrer ikke posisjon som er merket som isFallback', () => {
    const ok = saveLastKnownPosition({ lat: 59.7928, lon: 5.1723, isFallback: true });
    expect(ok).toBe(false);
    expect(loadLastKnownPosition()).toBeNull();
  });

  it('avviser ugyldige koordinater som NaN eller null', () => {
    expect(saveLastKnownPosition(null)).toBe(false);
    expect(saveLastKnownPosition({ lat: NaN, lon: 5.0 })).toBe(false);
    expect(saveLastKnownPosition({ lat: 60.0, lon: 'ugyldig' })).toBe(false);
  });
});

describe('saveCurrentPlace / loadCurrentPlace og felles lokalitet ved byte av artsgruppe', () => {
  it('bevarer isMine, isPrivate og isSuper på coords ved lagring og lasting', () => {
    saveCurrentPlace('Min private lokalitet', 12345, {
      lat: 59.7912,
      lon: 5.2045,
      acc: 50,
      isMine: true,
      isPrivate: true,
      isSuper: false,
    });
    const loaded = loadCurrentPlace();
    expect(loaded).not.toBeNull();
    expect(loaded.placeName).toBe('Min private lokalitet');
    expect(loaded.placeId).toBe(12345);
    expect(loaded.isMine).toBe(true);
    expect(loaded.isPrivate).toBe(true);
    expect(loaded.coords).toEqual({
      lat: 59.7912,
      lon: 5.2045,
      acc: 50,
      isMine: true,
      isPrivate: true,
      isSuper: false,
    });
  });

  it('Tilfelle 1 (ålmenn → anna gruppe → vel privat → fugl): nullstiller ålmenn ved byte til anna gruppe og beheld ny privat tilbake til fugl', () => {
    // 1. Brukaren vel ålmenn (grøn) lokalitet på fugl
    saveCurrentPlace(
      'Østensjøvannet',
      100,
      { lat: 59.89, lon: 10.83, isMine: false, isPrivate: false },
      { isMine: false, isPrivate: false }
    );
    expect(resolveCurrentPlaceForSpeciesGroup('8').place?.placeName).toBe('Østensjøvannet');

    // 2–3. Brukaren byter til ei anna artsgruppe (pattedyr, 11) som krev privat lokalitet -> nullstill
    const afterSwitchToMammals = resolveCurrentPlaceForSpeciesGroup('11');
    expect(afterSwitchToMammals).toEqual({ place: null, cleared: true });
    expect(loadCurrentPlace()).toBeNull();
    expect(isCurrentPlaceCleared()).toBe(true);

    // 4. Brukaren vel ein privat lokalitet på pattedyr
    saveCurrentPlace(
      'Skogteigen min',
      501,
      { lat: 59.85, lon: 5.31, acc: 100 },
      { isMine: true, isPrivate: true }
    );
    expect(isCurrentPlaceCleared()).toBe(false);

    // 5. Brukaren byter tilbake til fugl -> same private lokalitet skal framleis vera vald
    const backToBirds = resolveCurrentPlaceForSpeciesGroup('8');
    expect(backToBirds.cleared).toBe(false);
    expect(backToBirds.place).toMatchObject({
      placeName: 'Skogteigen min',
      placeId: 501,
      isMine: true,
      isPrivate: true,
    });
  });

  it('Tilfelle 1b (ålmenn → anna gruppe → tilbake til fugl utan nytt val): held lokaliteten nullstilt', () => {
    saveCurrentPlace('Østensjøvannet', 100, { lat: 59.89, lon: 10.83 }, { isMine: false, isPrivate: false });
    const onMammals = resolveCurrentPlaceForSpeciesGroup('11');
    expect(onMammals).toEqual({ place: null, cleared: true });
    expect(isCurrentPlaceCleared()).toBe(true);

    const backToBirds = resolveCurrentPlaceForSpeciesGroup('8');
    expect(backToBirds).toEqual({ place: null, cleared: false });
    expect(isCurrentPlaceCleared()).toBe(true);
  });

  it('Tilfelle 2 (fugl på privat → anna gruppe): beheld same private lokalitet utan å nullstilla', () => {
    // Med koordinatar
    saveCurrentPlace(
      'Hytta mi',
      502,
      { lat: 59.86, lon: 5.32, isMine: true, isPrivate: true },
      { isMine: true, isPrivate: true }
    );
    const onMammals = resolveCurrentPlaceForSpeciesGroup('11');
    expect(onMammals.cleared).toBe(false);
    expect(onMammals.place).toMatchObject({
      placeName: 'Hytta mi',
      placeId: 502,
      isMine: true,
      isPrivate: true,
    });

    // Også ved byte vidare til enda ei anna artsgruppe (t.d. karplantar, 1)
    const onPlants = resolveCurrentPlaceForSpeciesGroup('1');
    expect(onPlants.cleared).toBe(false);
    expect(onPlants.place?.placeName).toBe('Hytta mi');
  });

  it('beheld eigen privat lokalitet ved byte frå fugl til anna gruppe sjølv utan koordinatar eller via cached privat-ID / negativ offline-ID', () => {
    // Utan koordinatar, men med isMine-flagg på toppnivå
    saveCurrentPlace('Løa bak huset', 777, null, { isMine: true, isPrivate: true });
    expect(resolveCurrentPlaceForSpeciesGroup('11').place).toMatchObject({
      placeName: 'Løa bak huset',
      placeId: 777,
      isMine: true,
      isPrivate: true,
    });

    // Utan eksplisitte flagg, men ID ligg i brukaren sine eigne private lokalitetar
    saveCurrentPlace('Gammal lagra privat', 888, null);
    expect(resolveCurrentPlaceForSpeciesGroup('11', ['888']).place?.placeName).toBe('Gammal lagra privat');

    // Usend lokal nyoppretta privat lokalitet (negativ ID)
    saveCurrentPlace('Ny offline skog', -1700000111, null);
    expect(resolveCurrentPlaceForSpeciesGroup('11').place?.placeName).toBe('Ny offline skog');
  });

  it('nullstiller andres private lokalitet (isMine: false) ved byte til artsgruppe som krev eigen privat lokalitet', () => {
    saveCurrentPlace(
      'Andres hage',
      999,
      { lat: 59.88, lon: 5.34, isMine: false, isPrivate: true },
      { isMine: false, isPrivate: true }
    );
    expect(isPrivatePlace(loadCurrentPlace())).toBe(false);
    const res = resolveCurrentPlaceForSpeciesGroup('11');
    expect(res).toEqual({ place: null, cleared: true });
  });

  it('bakoverkompatible wrapperar bruker felles current_place_v1 og ryddar gammal separat nøkkel', () => {
    store['current_private_place_v1'] = JSON.stringify({
      placeName: 'Gammal nøkkel',
      placeId: 404,
      timestamp: Date.now(),
    });
    // Migrerings-fallback når berre gammal nøkkel finst
    expect(loadCurrentPlace()).toMatchObject({ placeName: 'Gammal nøkkel', placeId: 404, isMine: true, isPrivate: true });

    // saveCurrentPrivatePlace skriv til felles current_place_v1 og fjernar gammal nøkkel
    saveCurrentPrivatePlace('Skogteigen min', 501, { lat: 59.85, lon: 5.31, acc: 100 });
    expect(store['current_private_place_v1']).toBeUndefined();
    expect(loadCurrentPlace()).toMatchObject({ placeName: 'Skogteigen min', placeId: 501, isMine: true, isPrivate: true });
    expect(loadCurrentPrivatePlace()).toMatchObject({ placeName: 'Skogteigen min', placeId: 501 });

    clearCurrentPrivatePlace();
    expect(loadCurrentPlace()).toBeNull();
    expect(loadCurrentPrivatePlace()).toBeNull();
    expect(isCurrentPlaceCleared()).toBe(true);
  });

  it('arter.js og main.js brukar felles lokalitetslagring utan separat privat nøkkel', () => {
    const arterJs = readFileSync(resolve('public/js/arter.js'), 'utf8');
    const mainJs = readFileSync(resolve('public/js/main.js'), 'utf8');
    expect(arterJs).toContain('resolveCurrentPlaceForSpeciesGroup');
    expect(arterJs).toContain('saveCurrentPlace(');
    expect(arterJs).not.toContain('saveCurrentPrivatePlace');
    expect(arterJs).not.toContain('loadCurrentPrivatePlace');
    expect(mainJs).toContain('isCurrentPlaceCleared');
    expect(mainJs).toContain('saveCurrentPlace(');
  });
});

describe('activityDisplayName / activityBokmalName (i18n og AO-integritet)', () => {
  const activities = JSON.parse(readFileSync(resolve('public/data/activities.json'), 'utf8'));
  const mammalData = JSON.parse(readFileSync(resolve('public/data/pattedyr_lister.json'), 'utf8'));

  it('dekker alle fugleaktiviteter i activities.json og round-tripper eksakt til kanonisk bokmål', () => {
    for (const a of activities) {
      expect(ACTIVITY_NYNORSK_MAP).toHaveProperty(a.label);
      const nn = activityDisplayName(a.label, 'nn');
      expect(nn).toBeTruthy();
      expect(activityBokmalName(nn)).toBe(a.label);
      expect(activityDisplayName(a.label, 'nb')).toBe(a.label);
    }
  });

  it('dekker alle pattedyraktiviteter i pattedyr_lister.json og round-tripper eksakt til kanonisk bokmål', () => {
    for (const a of mammalData.activities) {
      expect(ACTIVITY_NYNORSK_MAP).toHaveProperty(a.label);
      const nn = activityDisplayName(a.label, 'nn');
      expect(nn).toBeTruthy();
      expect(activityBokmalName(nn)).toBe(a.label);
      expect(activityDisplayName(a.label, 'nb')).toBe(a.label);
    }
  });

  it('bevarer kjente nynorsk-oversettelser og gamle aliaser', () => {
    expect(activityDisplayName('Rastende', 'nn')).toBe('Rastande');
    expect(activityBokmalName('Rastande')).toBe('Rastende');
    expect(activityDisplayName('Sang/spill', 'nn')).toBe('Song/spel');
    expect(activityBokmalName('Song/spel')).toBe('Sang/spill');
    expect(activityDisplayName('Drektig hunn', 'nn')).toBe('Drektig ho');
    expect(activityBokmalName('Drektig ho')).toBe('Drektig hunn');
    expect(activityDisplayName('Stationær', 'nn')).toBe('Stasjonær');
    expect(activityBokmalName('Trekkjande mot Ø')).toBe('Trekkende mot Ø');
  });
});

describe('genderDisplayName / ageDisplayName (i18n og kanonisk bokmål)', () => {
  it('oversetter kjønn til nynorsk og tilbake til kanonisk bokmål', () => {
    expect(genderDisplayName('Hunn', 'nn')).toBe('Ho');
    expect(genderDisplayName('Hunnfarget', 'nn')).toBe('Hofarga');
    expect(genderDisplayName('Hann', 'nn')).toBe('Hann');
    expect(genderDisplayName('I par', 'nn')).toBe('I par');
    expect(genderDisplayName('Ikke oppgitt', 'nn')).toBe('Ikkje oppgjeve');
    expect(genderBokmalName('Ho')).toBe('Hunn');
    expect(genderBokmalName('Hofarga')).toBe('Hunnfarget');
    expect(genderBokmalName('Ikkje oppgjeve')).toBe('Ikke oppgitt');
  });

  it('oversetter pattedyr- og fuglealder til nynorsk og tilbake til kanonisk bokmål', () => {
    expect(ageDisplayName('Voksen', 'nn')).toBe('Vaksen');
    expect(ageDisplayName('Årsunge', 'nn')).toBe('Årsunge');
    expect(ageDisplayName('Fjorårsunge', 'nn')).toBe('Fjorårsunge');
    expect(ageDisplayName('Adult', 'nn')).toBe('Adult');
    expect(ageDisplayName('1K', 'nn')).toBe('1K');
    expect(ageBokmalName('Vaksen')).toBe('Voksen');
  });

  const mammalData = JSON.parse(readFileSync(resolve('public/data/pattedyr_lister.json'), 'utf8'));

  it('oversetter alle pattedyr-enheter (units) til nynorsk og tilbake til kanonisk bokmål', () => {
    for (const u of mammalData.units) {
      const nn = unitDisplayName(u.label, 'nn');
      expect(nn).toBeTruthy();
      expect(unitBokmalName(nn)).toBe(u.label);
      expect(unitDisplayName(u.label, 'nb')).toBe(u.label);
    }
    expect(unitDisplayName('Individer', 'nn')).toBe('Individ');
    expect(unitDisplayName('Kolonier', 'nn')).toBe('Koloniar');
    expect(unitBokmalName('Individ')).toBe('Individer');
    expect(unitBokmalName('Koloniar')).toBe('Kolonier');
  });

  it('oversetter alle pattedyr-metoder (discoveryMethods) til nynorsk og tilbake til kanonisk bokmål', () => {
    for (const m of mammalData.discoveryMethods) {
      const nn = discoveryMethodDisplayName(m.label, 'nn');
      expect(nn).toBeTruthy();
      expect(discoveryMethodBokmalName(nn)).toBe(m.label);
      expect(discoveryMethodDisplayName(m.label, 'nb')).toBe(m.label);
    }
    expect(discoveryMethodDisplayName('Hørt', 'nn')).toBe('Høyrt');
    expect(discoveryMethodDisplayName('Observasjon i hånden', 'nn')).toBe('Observasjon i handa');
    expect(discoveryMethodDisplayName('Artsvalg fra dataprogram', 'nn')).toBe('Artsval frå dataprogram');
    expect(discoveryMethodDisplayName('Detektor med høyfrekvensopptak', 'nn')).toBe('Detektor med høgfrekvensopptak');
    expect(discoveryMethodBokmalName('Høyrt')).toBe('Hørt');
    expect(discoveryMethodBokmalName('Observasjon i handa')).toBe('Observasjon i hånden');
  });

  it('brukar «avstand» som standardval for sortering av lokalitetar', () => {
    delete store.location_sort_mode_v1;
    expect(loadLocationSortMode()).toBe('avstand');

    saveLocationSortMode('standard');
    expect(loadLocationSortMode()).toBe('standard');

    saveLocationSortMode('avstand');
    expect(loadLocationSortMode()).toBe('avstand');
  });
});

