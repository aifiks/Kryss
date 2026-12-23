import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  buildSpeciesResultItem,
  renderResults,
  getSpeciesRarityBadgeInfo,
  preloadKommuneRarity,
  isoWeekNo,
} from '../../public/js/species-search.js';
import { setCachedRarity, getCachedRarity } from '../../public/js/rarity.js';

describe('Sjeldenheitsmerke i artslista (blå i og gul trekant)', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = '<div id="results"></div><div id="result-count"></div>';
  });

  afterEach(() => {
    vi.useRealTimers();
    globalThis.fetch = originalFetch;
  });

  it('viser inga merke for vanleg art (antallFunn >= 1000)', () => {
    const item = { taxonId: 3511, taxonName: 'knoppsvane', scientificName: 'Cygnus olor', antallFunn: 314446 };
    const el = buildSpeciesResultItem(item, false, () => {});
    expect(el.querySelector('.species-rarity-badge')).toBeNull();
  });

  it('viser blå i (.is-scarce) lengst til høgre for sparsam art (100–999 funn)', () => {
    const item = { taxonId: 101, taxonName: 'hauksanger', scientificName: 'Curruca nisoria', antallFunn: 420 };
    const el = buildSpeciesResultItem(item, false, () => {});
    const badge = el.querySelector('.species-rarity-badge.is-scarce');
    expect(badge).not.toBeNull();
    expect(el.lastElementChild).toBe(badge);
    expect(badge.querySelector('circle[fill="#0284c7"]')).not.toBeNull();
  });

  it('viser gul trekant (.is-rare) lengst til høgre for sjeldan art (< 100 funn)', () => {
    const item = { taxonId: 3527, taxonName: 'kobberand', scientificName: 'Oxyura jamaicensis', antallFunn: 63 };
    const el = buildSpeciesResultItem(item, false, () => {});
    const badge = el.querySelector('.species-rarity-badge.is-rare');
    expect(badge).not.toBeNull();
    expect(el.lastElementChild).toBe(badge);
    expect(badge.querySelector('path[fill="#facc15"]')).not.toBeNull();
  });

  it('skjuler merke for gruppetakson (erGruppe) og underart utan eige funntal (isSub + 0)', () => {
    expect(getSpeciesRarityBadgeInfo({ taxonName: 'ub. and', erGruppe: true })).toBeNull();
    expect(getSpeciesRarityBadgeInfo({ taxonName: 'kobberand, underarten jamaicensis', isSub: true, antallFunn: 0 })).toBeNull();
  });

  it('brukar cacha AO Information/Warning for aktiv lokalitet og dato i renderResults', () => {
    const today = new Date();
    const y = today.getFullYear();
    const m = String(today.getMonth() + 1).padStart(2, '0');
    const d = String(today.getDate()).padStart(2, '0');
    const dateStr = `${y}-${m}-${d}`;

    setCachedRarity(9001, 555, dateStr, '1,2', null, { Header: 'Lokalt sparsam' });
    setCachedRarity(9002, 555, dateStr, '1,2', { Header: 'Sjeldan i fylket' }, null);

    expect(getCachedRarity(9001, 555, dateStr).information.Header).toBe('Lokalt sparsam');

    const state = {
      currentPlaceId: 555,
      observations: [],
      activeIndex: 0,
      currentResults: [
        { taxonId: 9001, taxonName: 'gråspurv', scientificName: 'Passer domesticus', antallFunn: 50000 },
        { taxonId: 9002, taxonName: 'kjøttmeis', scientificName: 'Parus major', antallFunn: 90000 },
      ],
    };
    const dom = {
      resultsEl: document.getElementById('results'),
      resultCount: document.getElementById('result-count'),
    };
    renderResults(state, dom);

    const items = dom.resultsEl.querySelectorAll('.result-item');
    expect(items).toHaveLength(2);
    expect(items[0].querySelector('.species-rarity-badge.is-scarce')?.getAttribute('aria-label')).toBe('Lokalt sparsam');
    expect(items[1].querySelector('.species-rarity-badge.is-rare')?.getAttribute('aria-label')).toBe('Sjeldan i fylket');
  });

  it('preloadar kommune-cache og let negativ caching overstyra nasjonalt funntal', async () => {
    const today = new Date();
    const dateStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const week = isoWeekNo(dateStr);
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        areaKey: 'Bergen',
        weekNo: week,
        entries: {
          8001: { warning: null, information: null },
          8002: { warning: 'Sjeldan i Bergen', information: null },
        },
      }),
    });

    const state = {
      currentPlaceId: 700,
      observations: [{ date: dateStr }],
      activeIndex: 0,
    };

    await preloadKommuneRarity(state);

    expect(globalThis.fetch).toHaveBeenCalledWith(
      expect.stringContaining('/api/ao-rarity-kommune?siteId=700')
    );

    const rawSaved = localStorage.getItem('ao_kommune_rarity_v1');
    expect(rawSaved).toContain('8001');
    expect(rawSaved).toContain(`Bergen::${week}`);

    // Art 8001 har lågt nasjonalt funntal (50), men er negativt cacha i kommunen -> inga merke
    const badgeNormal = getSpeciesRarityBadgeInfo(
      { taxonId: 8001, taxonName: 'testart', antallFunn: 50 },
      state
    );
    expect(badgeNormal).toBeNull();

    // Art 8002 har høgt nasjonalt funntal, men kommunalt varsel -> gul trekant
    const badgeRare = getSpeciesRarityBadgeInfo(
      { taxonId: 8002, taxonName: 'sjeldanart', antallFunn: 50000 },
      state
    );
    expect(badgeRare?.level).toBe('rare');
    expect(badgeRare?.label).toBeTruthy();
  });

  it('debouncar POST /api/ao-rarity-batch og oppdaterer merke i DOM når svar kjem', async () => {
    vi.useFakeTimers();
    const today = new Date();
    const dateStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const week = isoWeekNo(dateStr);

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        areaKey: 'Voss',
        weekNo: week,
        entries: {
          9101: { warning: null, information: { Header: 'Sparsam på Voss' } },
        },
      }),
    });

    const state = {
      currentPlaceId: 701,
      observations: [{ date: dateStr }],
      activeIndex: 0,
      currentResults: [
        { taxonId: 9101, taxonName: 'grønspett', scientificName: 'Picus viridis', antallFunn: 12000 },
      ],
    };
    const dom = {
      resultsEl: document.getElementById('results'),
      resultCount: document.getElementById('result-count'),
    };

    renderResults(state, dom);
    // Før debounce: inga merke og inga fetch enno
    expect(dom.resultsEl.querySelector('.species-rarity-badge')).toBeNull();
    expect(globalThis.fetch).not.toHaveBeenCalled();

    // Etter ~450 ms debounce og oppløyst fetch-promise
    await vi.advanceTimersByTimeAsync(500);
    await Promise.resolve();
    await Promise.resolve();

    expect(globalThis.fetch).toHaveBeenCalledWith(
      '/api/ao-rarity-batch',
      expect.objectContaining({ method: 'POST' })
    );
    const updatedBadge = dom.resultsEl.querySelector('.species-rarity-badge.is-scarce');
    expect(updatedBadge).not.toBeNull();
    expect(updatedBadge?.getAttribute('aria-label')).toBe('Sparsam på Voss');
  });

  it('gir ikkje gul trekant når kommune-cache eller lokal cache berre har «Funn skjermes»', async () => {
    const today = new Date();
    const dateStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const week = isoWeekNo(dateStr);

    localStorage.setItem('ao_kommune_rarity_v1', JSON.stringify({
      buckets: {
        [`Bømlo::${week}`]: {
          entries: {
            3853: { warning: { Header: 'Funn skjermes', Body: 'Sensitiv art' }, information: null },
            3854: { warning: 'Funn skjermes', information: null },
          },
          ts: Date.now(),
        },
      },
      siteMap: {
        [`702::${week}`]: 'Bømlo',
      },
    }));

    const stateKommune = { currentPlaceId: 702, observations: [{ date: dateStr }] };
    const badgeObj = getSpeciesRarityBadgeInfo({ taxonId: 3853, taxonName: 'hønsehauk', antallFunn: 75680 }, stateKommune);
    expect(badgeObj?.level).toBe('scarce');
    expect(badgeObj?.label).toBe('Funn skjermes');

    const badgeStr = getSpeciesRarityBadgeInfo({ taxonId: 3854, taxonName: 'testart', antallFunn: 50000 }, stateKommune);
    expect(badgeStr?.level).toBe('scarce');
    expect(badgeStr?.label).toBe('Funn skjermes');

    // Lokalitetscache (ao_rarity_cache_v1) med gammal skjerming i warning
    localStorage.setItem('ao_rarity_cache_v1', JSON.stringify({
      [`site:703::3853::${dateStr}`]: {
        warning: { Header: 'Funn skjermes', Body: 'Funn av arten blir skjermet' },
        information: null,
        ts: Date.now(),
      },
    }));
    const stateSite = { currentPlaceId: 703, observations: [{ date: dateStr }] };
    const badgeCached = getSpeciesRarityBadgeInfo({ taxonId: 3853, taxonName: 'hønsehauk', antallFunn: 75680 }, stateSite);
    expect(badgeCached?.level).toBe('scarce');
  });

  it('hybridmodus brukar ikkje Hordaland-cache, sender maks 6 artar og oppdaterer merke medan lista er open', async () => {
    vi.useFakeTimers();
    const { setNetworkMode } = await import('../../public/js/offline-db.js');
    const { setHordalandRulesForTest } = await import('../../public/js/hordaland-rules.js');
    setNetworkMode('hybrid');
    setHordalandRulesForTest({
      '4227': {
        name: 'stillits',
        sci: 'Carduelis carduelis',
        rules: [{ area: 'Bergen', state: 'Sparsom(t)', warning: '20' }],
      },
    });

    const today = new Date();
    const dateStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const week = isoWeekNo(dateStr);

    // Art 9200 har allereie fersk lokal cache -> skal ikkje inn i batch-kallet
    setCachedRarity(9200, 710, dateStr, null, { Header: 'Allereie henta' }, null);

    const results = [
      { taxonId: 4227, taxonName: 'stillits', scientificName: 'Carduelis carduelis', antallFunn: 50000 },
      { taxonId: 9200, taxonName: 'art0', antallFunn: 50000 },
      { taxonId: 9201, taxonName: 'art1', antallFunn: 50000 },
      { taxonId: 9202, taxonName: 'art2', antallFunn: 50000 },
      { taxonId: 9203, taxonName: 'art3', antallFunn: 50000 },
      { taxonId: 9204, taxonName: 'art4', antallFunn: 50000 },
      { taxonId: 9205, taxonName: 'art5', antallFunn: 50000 },
      { taxonId: 9206, taxonName: 'art6', antallFunn: 50000 },
    ];
    const state = {
      selectedSpeciesGroup: '8',
      currentPlaceId: 710,
      currentPlaceCounty: 'Vestland',
      currentPlaceMunicipality: 'Bergen',
      observations: [{ date: dateStr }],
      activeIndex: 0,
      currentResults: results,
    };
    const dom = {
      resultsEl: document.getElementById('results'),
      resultCount: document.getElementById('result-count'),
    };

    try {
      // I hybridmodus skal stillits ikkje få Hordaland-merke før nettverket har svart
      expect(getSpeciesRarityBadgeInfo(results[0], state)).toBeNull();

      let resolveFetch;
      globalThis.fetch = vi.fn(() => new Promise((resolve) => {
        resolveFetch = resolve;
      }));

      renderResults(state, dom);
      await vi.advanceTimersByTimeAsync(500);

      expect(globalThis.fetch).toHaveBeenCalledTimes(1);
      const sentBody = JSON.parse(globalThis.fetch.mock.calls[0][1].body);
      expect(sentBody.taxonIds).toHaveLength(6);
      expect(sentBody.taxonIds).not.toContain(9200);
      expect(sentBody.taxonIds[0]).toBe(4227);

      // Ny info blir lagra via rarity.js medan lista framleis er open -> merke oppdaterer seg straks
      setCachedRarity(9206, 710, dateStr, null, { Header: 'Nettinfo live' }, null);
      const row9206 = dom.resultsEl.querySelector('.result-item[data-taxon-id="9206"]');
      expect(row9206?.querySelector('.species-rarity-badge.is-rare')?.getAttribute('aria-label')).toBe('Nettinfo live');

      // Når batch-svaret landar medan lista er open -> oppdater merke på stillits (4227)
      resolveFetch({
        ok: true,
        json: async () => ({
          areaKey: 'kommune:bergen|vestland',
          weekNo: week,
          entries: {
            4227: { warning: { Header: 'Sjeldan frå AO3' }, information: null },
          },
        }),
      });
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();

      const row4227 = dom.resultsEl.querySelector('.result-item[data-taxon-id="4227"]');
      expect(row4227?.querySelector('.species-rarity-badge.is-rare')?.getAttribute('aria-label')).toBe('Sjeldan frå AO3');
    } finally {
      setHordalandRulesForTest(null);
      setNetworkMode('online');
    }
  });
});

