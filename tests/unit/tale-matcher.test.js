import { describe, it, expect } from 'vitest';
import {
  cleanTranscriptText,
  normalizeNorwegianSpeech,
  levenshteinDistance,
  buildAllSpeciesTargets,
  matchSpeciesTranscript,
  matchLocalityTranscript,
  AUTO_SELECT_THRESHOLD,
} from '../../public/js/tale-matcher.js';

const SAMPLE_SPECIES = [
  { norwegian: 'løvsanger', nynorsk: 'lauvsongar', latin: 'Phylloscopus trochilus', antallFunn: 120000 },
  { norwegian: 'rødstrupe', nynorsk: 'raudstrupe', latin: 'Erithacus rubecula', antallFunn: 110000 },
  { norwegian: 'rødvingetrost', nynorsk: 'raudvengtrast', latin: 'Turdus iliacus', antallFunn: 95000, subspecies: [
    { norwegian: 'rødvingetrost, underarten coburni', latin: 'Turdus iliacus coburni', antallFunn: 120 },
  ] },
  { norwegian: 'gråsisik', nynorsk: 'gråsisik', latin: 'Acanthis flammea', antallFunn: 80000, subspecies: [
    { norwegian: 'brunsisik', latin: 'Acanthis flammea cabaret', antallFunn: 3500 },
  ] },
  { norwegian: 'polarsisik', nynorsk: 'polarsisik', latin: 'Acanthis hornemanni', antallFunn: 2500 },
  { norwegian: 'gråmåke', nynorsk: 'gråmåse', latin: 'Larus argentatus', antallFunn: 140000 },
  { norwegian: 'hvitkinngås', nynorsk: 'kvitkinngås', latin: 'Branta leucopsis', antallFunn: 55000 },
  { norwegian: 'kjøttmeis', nynorsk: 'kjøttmeis', latin: 'Parus major', antallFunn: 200000, subspecies: [
    { norwegian: 'kjøttmeis, underarten major', latin: 'Parus major major', antallFunn: 0 },
  ] },
  { norwegian: 'blåmeis', nynorsk: 'blåmeis', latin: 'Cyanistes caeruleus', antallFunn: 180000 },
  { norwegian: 'kråke', nynorsk: 'kråke', latin: 'Corvus corone', antallFunn: 670000 },
  { norwegian: 'gråspurv', nynorsk: 'gråsporv', latin: 'Passer domesticus', antallFunn: 295000 },
  { norwegian: 'dvergdykker', nynorsk: 'dvergdykkar', latin: 'Tachybaptus ruficollis', antallFunn: 6000 },
  { norwegian: 'ub. grå-/sildemåke', nynorsk: 'ub. grå-/sildemåse', latin: 'Larus sp.', erGruppe: true },
];

const SAMPLE_LOCALITIES = [
  { id: 101, name: 'Hiskjo', municipality: 'Bømlo', county: 'Vestland', distanceKm: 1.2 },
  { id: 102, name: 'Melkevika', municipality: 'Bømlo', county: 'Vestland', distanceKm: 2.5 },
  { id: 103, name: 'Sævarhagsvika', municipality: 'Bømlo', county: 'Vestland', distanceKm: 4.1 },
  { id: 104, name: 'Espevær', municipality: 'Bømlo', county: 'Vestland', distanceKm: 8.0 },
  { id: 105, name: 'Kvalvåg', municipality: 'Bømlo', county: 'Vestland', distanceKm: 5.5 },
  { id: 201, name: 'Melkevika', municipality: 'Tromsø', county: 'Troms', distanceKm: 1200 },
];

describe('normalizeNorwegianSpeech', () => {
  it('normaliserer nynorsk og bokmål til identisk kompakt nøkkel', () => {
    expect(normalizeNorwegianSpeech('lauvsongar').compact)
      .toBe(normalizeNorwegianSpeech('løvsanger').compact);
    expect(normalizeNorwegianSpeech('raudstrupe').compact)
      .toBe(normalizeNorwegianSpeech('rødstrupe').compact);
    expect(normalizeNorwegianSpeech('raudvengtrast').compact)
      .toBe(normalizeNorwegianSpeech('rødvingetrost').compact);
    expect(normalizeNorwegianSpeech('gråmåse').compact)
      .toBe(normalizeNorwegianSpeech('gråmåke').compact);
    expect(normalizeNorwegianSpeech('kvitkinngås').compact)
      .toBe(normalizeNorwegianSpeech('hvitkinngås').compact);
    expect(normalizeNorwegianSpeech('dvergdykkar').compact)
      .toBe(normalizeNorwegianSpeech('dvergdykker').compact);
  });

  it('fjerner innledende fyllord, slår sammen doble konsonanter og tåler særskriving', () => {
    expect(normalizeNorwegianSpeech('eg ser ein kjøttmeis.').compact)
      .toBe(normalizeNorwegianSpeech('kjøtmeis').compact);
    expect(normalizeNorwegianSpeech('blå meis').compact)
      .toBe(normalizeNorwegianSpeech('blåmeis').compact);
  });

  it('normaliserer vestlandske stedsnavnsendelser i lokalitetsmodus', () => {
    expect(normalizeNorwegianSpeech('Melkeviken', { mode: 'locality' }).compact)
      .toBe(normalizeNorwegianSpeech('Melkevika', { mode: 'locality' }).compact);
    expect(normalizeNorwegianSpeech('Sævarhags vika', { mode: 'locality' }).compact)
      .toBe(normalizeNorwegianSpeech('Sævarhagsvika', { mode: 'locality' }).compact);
  });
});

describe('levenshteinDistance', () => {
  it('beregner eksakt redigeringsavstand', () => {
    expect(levenshteinDistance('blåmeis', 'blåmeis')).toBe(0);
    expect(levenshteinDistance('hiskjo', 'hiskje')).toBe(1);
    expect(levenshteinDistance('', 'abc')).toBe(3);
  });
});

describe('matchSpeciesTranscript (Modus A)', () => {
  const targets = buildAllSpeciesTargets(SAMPLE_SPECIES, 'nn');

  it('ekskluderer grupper (erGruppe: true) og bevarer AO-kompatible bokmålsfelt', () => {
    expect(targets.some((t) => t.norwegian.includes('ub.'))).toBe(false);
    const lauv = targets.find((t) => t.latin === 'Phylloscopus trochilus');
    expect(lauv.label).toBe('lauvsongar');
    expect(lauv.raw.taxonName).toBe('løvsanger');
    expect(lauv.raw.nynorsk).toBe('lauvsongar');
    expect(lauv.raw.scientificName).toBe('Phylloscopus trochilus');
  });

  it('auto-velger art ved bokmåls-transkripsjon av nynorsk/dialekt (>80 % treffsikkerhet)', () => {
    const res = matchSpeciesTranscript('Løvsanger.', targets, { lang: 'nn' });
    expect(res.topMatch).not.toBeNull();
    expect(res.topMatch.label).toBe('lauvsongar');
    expect(res.topMatch.item.taxonName).toBe('løvsanger');
    expect(res.topMatch.score).toBeGreaterThan(AUTO_SELECT_THRESHOLD);
    expect(res.autoSelect).toBe(true);
  });

  it('matcher underarter både på eget navn og latinsk underartsepitet', () => {
    const sub1 = matchSpeciesTranscript('brunsisik', targets, { lang: 'nn' });
    expect(sub1.topMatch.item.scientificName).toBe('Acanthis flammea cabaret');
    expect(sub1.topMatch.item.isSub).toBe(true);
    expect(sub1.autoSelect).toBe(true);

    const sub2 = matchSpeciesTranscript('rødvingetrost coburni', targets, { lang: 'nn' });
    expect(sub2.topMatch.item.scientificName).toBe('Turdus iliacus coburni');
    expect(sub2.autoSelect).toBe(true);
  });

  it('ekskluderer alle underarter når includeSubtaxa er false (f.eks. kjøttmeis fremfor kjøttmeis, underarten major)', () => {
    const res = matchSpeciesTranscript('kjøttmeis major', targets, { lang: 'nn', includeSubtaxa: false });
    expect(res.topMatch).not.toBeNull();
    expect(res.topMatch.label).toBe('kjøttmeis');
    expect(res.topMatch.isSubspecies).toBe(false);
    expect(res.candidates.every((c) => !c.isSubspecies)).toBe(true);
  });

  it('returnerer toppmatch pluss 2–3 runner-up-kandidater og auto-velger ikke ved lav konfidens', () => {
    const res = matchSpeciesTranscript('sisik', targets, { lang: 'nn' });
    expect(res.candidates.length).toBeGreaterThanOrEqual(2);
    expect(res.candidates.length).toBeLessThanOrEqual(4);
    expect(res.autoSelect).toBe(false);
  });

  it('fjerner avsluttende punktum, matcher fonetisk («Grake.» -> kråke) og velger alltid beste art fra lista', () => {
    expect(cleanTranscriptText('Romspørrelse.')).toBe('Romspørrelse');
    expect(cleanTranscriptText('Grake.')).toBe('Grake');

    const grake = matchSpeciesTranscript('Grake.', targets, { lang: 'nn' });
    expect(grake.transcript).toBe('Grake');
    expect(grake.topMatch).not.toBeNull();
    expect(grake.topMatch.label).toBe('kråke');

    const graspurv = matchSpeciesTranscript('Gråspurv.', targets, { lang: 'nn' });
    expect(graspurv.transcript).toBe('Gråspurv');
    expect(graspurv.topMatch.label).toBe('gråsporv');

    // Selv ved svært dårlig transkripsjon skal den alltid finne minst dårlige art fra listen
    const garbled = matchSpeciesTranscript('Romspørrelse.', targets, { lang: 'nn' });
    expect(garbled.transcript).toBe('Romspørrelse');
    expect(garbled.topMatch).not.toBeNull();
    expect(garbled.candidates.length).toBeGreaterThan(0);

    const takk = matchSpeciesTranscript('Takk.', targets, { lang: 'nn' });
    expect(takk.transcript).toBe('Takk');
    expect(takk.topMatch).not.toBeNull();
  });
});

describe('matchLocalityTranscript (Modus B)', () => {
  it('matcher vestlandske/bømlo-lokaliteter selv med små transkripsjonsavvik', () => {
    const res1 = matchLocalityTranscript('Sevarhagsvika', SAMPLE_LOCALITIES);
    expect(res1.topMatch.label).toBe('Sævarhagsvika');
    expect(res1.autoSelect).toBe(true);

    const res2 = matchLocalityTranscript('Hiskja', SAMPLE_LOCALITIES);
    expect(res2.topMatch.label).toBe('Hiskjo');
    expect(res2.topMatch.score).toBeGreaterThan(AUTO_SELECT_THRESHOLD);
  });

  it('foretrekker nærmeste lokalitet ved navnelikhet', () => {
    const res = matchLocalityTranscript('Melkeviken', SAMPLE_LOCALITIES);
    expect(res.topMatch.item.id).toBe(102);
    expect(res.topMatch.item.municipality).toBe('Bømlo');
  });
});
