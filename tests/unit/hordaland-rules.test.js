import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  isDateInPeriod,
  lookupHordalandRule,
  classifyHordalandRule,
  formatHordalandRuleLabel,
  resolveHordalandSiteContext,
  getHordalandRarityBadgeInfo,
  getHordalandOfflineWarning,
  setHordalandRulesForTest,
} from '../../public/js/hordaland-rules.js';
import { getSpeciesRarityBadgeInfo } from '../../public/js/species-search.js';
import { checkRarity, setCachedRarity } from '../../public/js/rarity.js';
import { setNetworkMode } from '../../public/js/offline-db.js';

const ROOT = path.resolve(__dirname, '../..');
const REAL_RULES = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'public/data/ao-hordaland-rules.json'), 'utf-8'),
);

beforeEach(() => {
  localStorage.clear();
  setNetworkMode('online');
  setHordalandRulesForTest(REAL_RULES);
});

afterEach(() => {
  setHordalandRulesForTest(null);
  vi.restoreAllMocks();
});

describe('hordaland-rules.js', () => {
  it('handterer datointervaller inkludert periodar som kryssar nyttår', () => {
    expect(isDateInPeriod('06-01', '05-15..09-15')).toBe(true);
    expect(isDateInPeriod('04-01', '05-15..09-15')).toBe(false);
    expect(isDateInPeriod('12-15', '12-01..02-29')).toBe(true);
    expect(isDateInPeriod('01-10', '12-01..02-29')).toBe(true);
    expect(isDateInPeriod('02-29', '12-01..02-29')).toBe(true);
    expect(isDateInPeriod('03-01', '12-01..02-29')).toBe(false);
  });

  it('vel strengaste aktive regel når fleire reglar matchar same dato (t.d. sangsvane 3510)', () => {
    const vinter = lookupHordalandRule(3510, '2026-01-15', 'Bergen');
    expect(vinter.rule.state).toBe('Vanlig');
    expect(classifyHordalandRule(vinter.rule)).toBeNull();

    const sommar = lookupHordalandRule(3510, '2026-07-01', 'Bergen');
    expect(sommar.rule.state).toBe('Sparsom(t)');
    expect(sommar.rule.warning).toBe('20');
    expect(classifyHordalandRule(sommar.rule)).toBe('scarce');
  });

  it('bruker kommunespesifikk regel når kommunen matchar area og overser committee åleine (stillits 4227 på Bømlo)', () => {
    const bomlo = lookupHordalandRule(4227, '2026-06-01', 'Bømlo');
    expect(bomlo.rule.state).toBe('Vanlig');
    expect(bomlo.rule.committee).toBe('LRSK');
    // Viktig unntak: ingen ikon når berre committee er sett utan warning/evidence
    expect(classifyHordalandRule(bomlo.rule)).toBeNull();

    const bergen = lookupHordalandRule(4227, '2026-06-01', 'Bergen');
    expect(bergen.rule.state).toBe('Sparsom(t)');
    expect(bergen.rule.warning).toBe('20');
    expect(classifyHordalandRule(bergen.rule)).toBe('scarce');
  });

  it('prioriterer warning 30 > 20, deretter evidence, deretter NSKF > LRSK', () => {
    const custom = {
      '99999': {
        name: 'testart',
        rules: [
          { state: 'Sparsom(t)', warning: '20', committee: 'LRSK' },
          { state: 'Sjelden/lokalt forekommende', warning: '20', committee: 'NSKF', evidence: 'Beskrivelse' },
          { state: 'Ekstremt sjelden (1-10)', warning: '30', committee: 'NSKF', evidence: 'Dokumentasjon' },
        ],
      },
    };
    const hit = lookupHordalandRule(99999, '2026-06-01', 'Bergen', custom);
    expect(hit.rule.warning).toBe('30');
    expect(classifyHordalandRule(hit.rule)).toBe('rare');
    expect(formatHordalandRuleLabel(hit.rule)).toBe('Ekstremt sjelden (1-10) (NSKF · Dokumentasjon)');

    // Berre evidence (utan warning) gir òg gul trekant ('rare')
    expect(classifyHordalandRule({ state: 'Uregelmessig', evidence: 'Beskrivelse' })).toBe('rare');
  });

  it('detekterer Hordaland-lokalitetar via fylke eller vestlandskommune, og avviser andre fylke', () => {
    expect(resolveHordalandSiteContext({ currentPlaceCounty: 'Hordaland', currentPlaceMunicipality: 'Bergen' }).inHordaland).toBe(true);
    expect(resolveHordalandSiteContext({ currentPlaceCounty: 'Vestland', currentPlaceMunicipality: 'Bømlo' }).inHordaland).toBe(true);
    expect(resolveHordalandSiteContext({ currentPlaceCounty: 'Rogaland', currentPlaceMunicipality: 'Haugesund' }).inHordaland).toBe(false);
    expect(resolveHordalandSiteContext({ currentPlaceCounty: 'Innlandet', currentPlaceMunicipality: 'Os' }).inHordaland).toBe(false);
  });
});

describe('Integrasjon i species-search.js og rarity.js', () => {
  it('viser rett ikon i søkelista for Hordaland og fell tilbake til nasjonal liste utanfor Hordaland', () => {
    const stillits = { taxonId: 4227, taxonName: 'Stillits', antallFunn: 500 }; // nasjonalt sjeldan (< 1000)

    const bomloState = {
      selectedSpeciesGroup: '8',
      currentPlaceId: 10,
      currentPlaceCounty: 'Vestland',
      currentPlaceMunicipality: 'Bømlo',
    };
    expect(getSpeciesRarityBadgeInfo(stillits, bomloState)).toBeNull();

    const bergenState = {
      selectedSpeciesGroup: '8',
      currentPlaceId: 11,
      currentPlaceCounty: 'Vestland',
      currentPlaceMunicipality: 'Bergen',
    };
    const bergenBadge = getSpeciesRarityBadgeInfo(stillits, bergenState);
    expect(bergenBadge).toEqual({ level: 'scarce', label: 'Sparsom(t)' });

    const rogalandState = {
      selectedSpeciesGroup: '8',
      currentPlaceId: 12,
      currentPlaceCounty: 'Rogaland',
      currentPlaceMunicipality: 'Stavanger',
    };
    expect(getSpeciesRarityBadgeInfo(stillits, rogalandState)?.level).toBe('scarce');

    // Underart utan taxonId i norske_arter.json (t.d. sibirgransongar) skal matcha på latinName
    const sibirgransongar = {
      norwegian: 'sibirgransanger',
      nynorsk: 'sibirgransongar',
      latin: 'P. c. tristis',
      latinName: 'Phylloscopus collybita tristis',
      antallFunn: 0,
      isSub: true,
    };
    const sibirBadge = getSpeciesRarityBadgeInfo(sibirgransongar, bomloState);
    expect(sibirBadge).toEqual({
      level: 'rare',
      label: 'Meget sjelden (11-100) (LRSK · Beskrivelse)',
    });

    // Underartar utan eiga oppføring i Hordaland-reglane fell tilbake til parentId
    const svartglenteSub = {
      norwegian: 'svartglente, underarten migrans',
      latinName: 'Milvus migrans migrans',
      parentId: 3890,
      antallFunn: 0,
      isSub: true,
    };
    expect(getSpeciesRarityBadgeInfo(svartglenteSub, bomloState)).toEqual({
      level: 'rare',
      label: 'Ekstremt sjelden (1-10) (LRSK · Beskrivelse)',
    });

    const rodtoppSub = {
      norwegian: 'rødtoppfuglekonge, underarten ignicapilla',
      latinName: 'Regulus ignicapilla ignicapilla',
      parentId: 4476,
      antallFunn: 0,
      isSub: true,
    };
    expect(getSpeciesRarityBadgeInfo(rodtoppSub, bomloState)).toEqual({
      level: 'rare',
      label: 'Meget sjelden (11-100) (LRSK · Beskrivelse)',
    });
  });

  it('offline: bruker Hordaland-reglar i rarity.js når ferskt ValidateSighting-svar manglar, men prioriterer fersk cache', () => {
    setNetworkMode('offline');
    const dom = {
      rarityWarning: document.createElement('div'),
      rarityWarningHeader: document.createElement('div'),
      rarityWarningBody: document.createElement('div'),
    };
    dom.rarityWarning.style.display = 'none';

    const state = {
      selectedSpeciesGroup: '8',
      selectedSpecies: { taxonId: 4438, taxonName: 'Rørsanger' },
      currentPlaceId: 501,
      currentPlaceCounty: 'Hordaland',
      currentPlaceMunicipality: 'Bergen',
    };

    checkRarity(state, dom);
    expect(dom.rarityWarning.style.display).toBe('');
    expect(dom.rarityWarningHeader.textContent).toContain('Meget sjelden (11-100)');
    expect(dom.rarityWarningHeader.textContent).toContain('LRSK');
    expect(dom.rarityWarningHeader.textContent).toContain('Beskrivelse');

    // Fersk negativ ValidateSighting-cache skal ha høgare prioritet enn statisk fil offline
    const today = new Date();
    const dateStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    setCachedRarity(4438, 501, dateStr, null, null, null);
    state.selectedSpecies = { taxonId: 4438, taxonName: 'Rørsanger' };
    // Tving ny sjekk med anna siteId/same dato eller anna art med fersk cache
    const state2 = {
      ...state,
      currentPlaceId: 502,
      selectedSpecies: { taxonId: 4438, taxonName: 'Rørsanger' },
    };
    setCachedRarity(4438, 502, dateStr, null, { Header: 'Live AO-varsel', Body: 'Fra AO3' }, null);
    checkRarity(state2, dom);
    expect(dom.rarityWarningHeader.textContent).toBe('Live AO-varsel');
  });

  it('online: getHordalandOfflineWarning blir ikkje brukt til å overstyra live ValidateSighting', async () => {
    setNetworkMode('online');
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ warning: null, information: null }),
    });
    vi.stubGlobal('fetch', fetchMock);
    localStorage.setItem('ao_tokens', JSON.stringify({ loginToken: 'L', authCookie: 'A' }));

    const dom = {
      rarityWarning: document.createElement('div'),
      rarityWarningHeader: document.createElement('div'),
      rarityWarningBody: document.createElement('div'),
    };
    dom.rarityWarning.style.display = 'none';

    const state = {
      selectedSpeciesGroup: '8',
      selectedSpecies: { taxonId: 4438, taxonName: 'Rørsanger' },
      currentPlaceId: 601,
      currentPlaceCounty: 'Hordaland',
      currentPlaceMunicipality: 'Bergen',
    };

    checkRarity(state, dom);
    // Online skal ikkje visa offline Hordaland-boks før live ValidateSighting svarer
    expect(dom.rarityWarning.style.display).toBe('none');
  });
});
