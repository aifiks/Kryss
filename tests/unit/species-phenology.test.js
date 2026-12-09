import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  SEASON_MULTIPLIERS,
  getSpeciesSeasonProfile,
  evaluateSpeciesSeasonality,
  readLocalSeasonalContext,
  buildSeasonalSpeciesSeedNames,
} from '../../public/js/species-phenology.js';
import {
  buildAllSpeciesTargets,
  matchSpeciesTranscript,
} from '../../public/js/tale-matcher.js';

const ALL_NORWEGIAN_SPECIES = JSON.parse(
  readFileSync(resolve(process.cwd(), 'public/data/norske_arter.json'), 'utf8')
);

describe('species-phenology regelbasert sesongklassifisering', () => {
  it('klassifiserer sommertrekkfugler, vestlandske overvintrere, vintergjester og nasjonale sjeldenheter riktig', () => {
    // Sommertrekkfugler
    const lauv = getSpeciesSeasonProfile({ norwegian: 'løvsanger', nynorsk: 'lauvsongar', latin: 'Phylloscopus trochilus', antallFunn: 307948 });
    expect(lauv.category).toBe('summer');
    expect(evaluateSpeciesSeasonality(lauv, 6).multiplier).toBe(SEASON_MULTIPLIERS.IN_SEASON);
    expect(evaluateSpeciesSeasonality(lauv, 3).multiplier).toBe(SEASON_MULTIPLIERS.SHOULDER);
    expect(evaluateSpeciesSeasonality(lauv, 10).multiplier).toBe(SEASON_MULTIPLIERS.SHOULDER);
    expect(evaluateSpeciesSeasonality(lauv, 1).multiplier).toBe(SEASON_MULTIPLIERS.OUT_OF_SEASON);

    const svale = getSpeciesSeasonProfile({ norwegian: 'låvesvale', latin: 'Hirundo rustica', antallFunn: 309901 });
    expect(svale.category).toBe('summer');
    expect(evaluateSpeciesSeasonality(svale, 1).multiplier).toBe(SEASON_MULTIPLIERS.OUT_OF_SEASON);

    const terne = getSpeciesSeasonProfile({ norwegian: 'makrellterne', latin: 'Sterna hirundo', antallFunn: 95000 });
    expect(terne.category).toBe('summer');
    expect(evaluateSpeciesSeasonality(terne, 12).multiplier).toBe(SEASON_MULTIPLIERS.OUT_OF_SEASON);

    // Vestlandske helårsarter og overvintrende unntak (inkl. fuglekonge og kystvadere)
    for (const sp of [
      { norwegian: 'fuglekonge', latin: 'Regulus regulus', antallFunn: 161801 },
      { norwegian: 'rødstrupe', nynorsk: 'raudstrupe', latin: 'Erithacus rubecula', antallFunn: 428362 },
      { norwegian: 'svarttrost', nynorsk: 'svarttrast', latin: 'Turdus merula', antallFunn: 561902 },
      { norwegian: 'gjerdesmett', latin: 'Troglodytes troglodytes', antallFunn: 264556 },
      { norwegian: 'fjæreplytt', latin: 'Calidris maritima', antallFunn: 47759 },
      { norwegian: 'tjeld', latin: 'Haematopus ostralegus', antallFunn: 378395 },
      { norwegian: 'storspove', latin: 'Numenius arquata', antallFunn: 219960 },
      { norwegian: 'enkeltbekkasin', latin: 'Gallinago gallinago', antallFunn: 167982 },
      { norwegian: 'kjøttmeis', latin: 'Parus major', antallFunn: 646041 },
      { norwegian: 'flaggspett', latin: 'Dendrocopos major', antallFunn: 254040 },
    ]) {
      const prof = getSpeciesSeasonProfile(sp);
      expect(prof.category).toBe('year_round');
      expect(evaluateSpeciesSeasonality(prof, 1).multiplier).toBe(SEASON_MULTIPLIERS.IN_SEASON);
      expect(evaluateSpeciesSeasonality(prof, 7).multiplier).toBe(SEASON_MULTIPLIERS.IN_SEASON);
    }

    // Deltrekkere og potensielle vestlandske overvintrere (skal aldri straffes som out_of_season i januar)
    const munk = getSpeciesSeasonProfile({ norwegian: 'munk', latin: 'Sylvia atricapilla', antallFunn: 193197 });
    expect(evaluateSpeciesSeasonality(munk, 1).multiplier).toBe(SEASON_MULTIPLIERS.SHOULDER);
    const gransanger = getSpeciesSeasonProfile({ norwegian: 'gransanger', latin: 'Phylloscopus collybita', antallFunn: 267948 });
    expect(evaluateSpeciesSeasonality(gransanger, 1).multiplier).toBe(SEASON_MULTIPLIERS.SHOULDER);

    for (const sp of [
      { norwegian: 'rugde', latin: 'Scolopax rusticola', antallFunn: 67448 },
      { norwegian: 'kvartbekkasin', latin: 'Lymnocryptes minimus', antallFunn: 12009 },
      { norwegian: 'lappspove', latin: 'Limosa lapponica', antallFunn: 57881 },
      { norwegian: 'vipe', latin: 'Vanellus vanellus', antallFunn: 265185 },
      { norwegian: 'sanglerke', nynorsk: 'songlerke', latin: 'Alauda arvensis', antallFunn: 194350 },
      { norwegian: 'heipiplerke', latin: 'Anthus pratensis', antallFunn: 310297 },
      { norwegian: 'vintererle', latin: 'Motacilla cinerea', antallFunn: 50000 },
      { norwegian: 'trelerke', latin: 'Lullula arborea', antallFunn: 5618 },
      { norwegian: 'svartstrupe', latin: 'Saxicola rubicola', antallFunn: 12563 },
    ]) {
      const ev = evaluateSpeciesSeasonality(sp, 1);
      expect(ev.status).not.toBe('out_of_season');
      expect(ev.multiplier).toBeGreaterThanOrEqual(SEASON_MULTIPLIERS.SHOULDER);
    }

    // Vintergjester
    for (const sp of [
      { norwegian: 'sidensvans', latin: 'Bombycilla garrulus', antallFunn: 80000 },
      { norwegian: 'alkekonge', latin: 'Alle alle', antallFunn: 25486 },
      { norwegian: 'islom', latin: 'Gavia immer', antallFunn: 40897 },
      { norwegian: 'polarmåke', latin: 'Larus hyperboreus', antallFunn: 22466 },
      { norwegian: 'praktærfugl', latin: 'Somateria spectabilis', antallFunn: 13542 },
      { norwegian: 'stellerand', latin: 'Polysticta stelleri', antallFunn: 4085 },
    ]) {
      const prof = getSpeciesSeasonProfile(sp);
      expect(prof.category).toBe('winter');
      expect(evaluateSpeciesSeasonality(prof, 1).multiplier).toBe(SEASON_MULTIPLIERS.IN_SEASON);
      expect(evaluateSpeciesSeasonality(prof, 7).multiplier).toBe(SEASON_MULTIPLIERS.OUT_OF_SEASON);
    }

    // Nasjonale sjeldenheter (< 1000 funn)
    const kaneland = getSpeciesSeasonProfile({ norwegian: 'kaneland', latin: 'Spatula cyanoptera', antallFunn: 3 });
    expect(kaneland.category).toBe('rare');
    expect(evaluateSpeciesSeasonality(kaneland, 5).multiplier).toBe(SEASON_MULTIPLIERS.RARE);
  });

  it('bruker eksisterende lokalitets- og AO-sjeldenhetscache til å løfte lokalt bekreftede arter', () => {
    const fakeStore = {
      data: {
        current_place_v1: JSON.stringify({ placeId: '101', placeName: 'Hiskjo', timestamp: Date.now() }),
        ao_site_areas_v1: JSON.stringify({ '101': '4613' }),
        ao_rarity_cache_v1: JSON.stringify({
          'areas:4613::9991::2026-01-15': { warning: null, ts: Date.now() },
          'site:101::9992::2026-01-15': { warning: { Header: 'Sjelden art', Body: 'Uvanlig vinterfunn' }, ts: Date.now() },
        }),
        fugleobservasjoner_v1: JSON.stringify({
          observations: [
            {
              placeId: '101',
              placeName: 'Hiskjo',
              species: { taxonId: 4372, taxonName: 'låvesvale', nynorsk: 'låvesvale' },
            },
          ],
        }),
      },
      getItem(k) { return this.data[k] ?? null; },
    };

    const ctx = readLocalSeasonalContext({ month: 1, storage: fakeStore });
    expect(ctx.locallyConfirmedTaxonIds.has('9991')).toBe(true);
    expect(ctx.locallyConfirmedNames.has('låvesvale')).toBe(true);
    expect(ctx.locallyRareTaxonIds.has('9992')).toBe(true);

    // Lokalt bekreftet art får 1.05 selv i januar
    const localSwallow = evaluateSpeciesSeasonality(
      { norwegian: 'låvesvale', latin: 'Hirundo rustica', antallFunn: 309901 },
      1,
      ctx
    );
    expect(localSwallow.multiplier).toBe(SEASON_MULTIPLIERS.IN_SEASON);
    expect(localSwallow.locallyConfirmed).toBe(true);

    // Lokalt sjeldenhetsflagget art fra AO får 0.85 (rare)
    const localRare = evaluateSpeciesSeasonality(
      { taxonId: 9992, norwegian: 'gråspurv', latin: 'Passer domesticus', antallFunn: 297612 },
      1,
      ctx
    );
    expect(localRare.multiplier).toBe(SEASON_MULTIPLIERS.RARE);
    expect(localRare.status).toBe('rare');
  });

  it('beholder nær-eksakte treff (textScore >= 0.92) utenfor sesong i topp 3 på hele norske_arter.json, men hindrer autoSelect', () => {
    const allTargets = buildAllSpeciesTargets(ALL_NORWEGIAN_SPECIES, 'nn');

    // Sommerart sagt tydelig i januar: skal ligge i topp 3 hurtigvalg, men IKKE auto-velges
    const janWarbler = matchSpeciesTranscript('lauvsongar', allTargets, {
      lang: 'nn',
      includeSubtaxa: false,
      month: 1,
    });
    expect(janWarbler.candidates.slice(0, 3).some((c) => c.label === 'lauvsongar')).toBe(true);
    expect(janWarbler.autoSelect).toBe(false);
    expect(janWarbler.requiresConfirmation).toBe(true);

    // Samme sommerart i juni: auto-velges direkte
    const junWarbler = matchSpeciesTranscript('lauvsongar', allTargets, {
      lang: 'nn',
      includeSubtaxa: false,
      month: 6,
    });
    expect(junWarbler.topMatch.label).toBe('lauvsongar');
    expect(junWarbler.autoSelect).toBe(true);
    expect(junWarbler.requiresConfirmation).toBe(false);

    // Tvetydig uttale mellom vintergjest (sidensvans) og sommergjest (sivsanger) vipper etter sesong
    const pairTargets = buildAllSpeciesTargets([
      { norwegian: 'sidensvans', nynorsk: 'sidensvans', latin: 'Bombycilla garrulus', antallFunn: 80000 },
      { norwegian: 'sivsanger', nynorsk: 'sivsongar', latin: 'Acrocephalus schoenobaenus', antallFunn: 80000 },
    ], 'nb');
    const janAmbiguous = matchSpeciesTranscript('sivsvans', pairTargets, {
      lang: 'nb',
      includeSubtaxa: false,
      month: 1,
    });
    const julAmbiguous = matchSpeciesTranscript('sidensanger', pairTargets, {
      lang: 'nb',
      includeSubtaxa: false,
      month: 7,
    });
    expect(janAmbiguous.topMatch.label).toBe('sidensvans');
    expect(julAmbiguous.topMatch.label).toBe('sivsanger');
    // Og selv for eksakt 'sivsvans' får sivsanger høyere score i juli enn i januar, og sidensvans høyere i januar enn i juli
    const julSivsvans = matchSpeciesTranscript('sivsvans', pairTargets, { lang: 'nb', month: 7 });
    const janSidenScore = janAmbiguous.candidates.find((c) => c.label === 'sidensvans').score;
    const julSidenScore = julSivsvans.candidates.find((c) => c.label === 'sidensvans').score;
    expect(janSidenScore).toBeGreaterThan(julSidenScore);
  });

  it('bygger dynamisk sesongtilpasset frøliste uten arter utenfor sesong', () => {
    const winterSeeds = buildSeasonalSpeciesSeedNames({ month: 1, maxNames: 50 });
    expect(winterSeeds.length).toBe(50);
    expect(winterSeeds).toContain('sidensvans');
    expect(winterSeeds).not.toContain('lauvsongar');
    expect(winterSeeds).not.toContain('tårnseiler');

    const summerSeeds = buildSeasonalSpeciesSeedNames({ month: 6, maxNames: 50 });
    expect(summerSeeds.length).toBe(50);
    expect(summerSeeds).toContain('lauvsongar');
    expect(summerSeeds).toContain('tårnseiler');
    expect(summerSeeds).not.toContain('alkekonge');
  });
});
