import { describe, it, expect, beforeEach } from 'vitest';
import { buildSpeciesResultItem, renderResults, getSpeciesRarityBadgeInfo } from '../../public/js/species-search.js';
import { setCachedRarity, getCachedRarity } from '../../public/js/rarity.js';

describe('Sjeldenheitsmerke i artslista (blå i og gul trekant)', () => {
  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = '<div id="results"></div><div id="result-count"></div>';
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
});
