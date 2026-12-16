import { describe, it, expect } from 'vitest';
import {
  cleanTranscriptText,
  normalizeNorwegianSpeech,
  levenshteinDistance,
  buildAllSpeciesTargets,
  computeSpeciesPriorAdjustment,
  matchSpeciesTranscript,
  matchLocalityTranscript,
  parseVoiceCommand,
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

  it('normaliserer higre=hegre, håve=hode/hovud og sentrale norske/vestlandske dialektvarianter uten feilkollisjoner', () => {
    // Eksplisitte dialektkrav: higre = hegre, håve = hode/hovud
    expect(normalizeNorwegianSpeech('gråhigre').compact)
      .toBe(normalizeNorwegianSpeech('gråhegre').compact);
    expect(normalizeNorwegianSpeech('silkehigre').compact)
      .toBe(normalizeNorwegianSpeech('silkehegre').compact);
    expect(normalizeNorwegianSpeech('raudhåveand').compact)
      .toBe(normalizeNorwegianSpeech('rødhodeand').compact);
    expect(normalizeNorwegianSpeech('raudhovudand').compact)
      .toBe(normalizeNorwegianSpeech('rødhodeand').compact);
    expect(normalizeNorwegianSpeech('svarthåvesongar').compact)
      .toBe(normalizeNorwegianSpeech('svarthodesanger').compact);
    expect(normalizeNorwegianSpeech('gråhåvevipe').compact)
      .toBe(normalizeNorwegianSpeech('gråhovudvipe').compact);

    // Måse/måsa, skjor/skjur/sjura, gauk/gjøk, dukkar/dykker, flugesnappar, seglar, krossnebb, auge
    expect(normalizeNorwegianSpeech('gråmåsa').compact)
      .toBe(normalizeNorwegianSpeech('gråmåke').compact);
    expect(normalizeNorwegianSpeech('feskemåsa').compact)
      .toBe(normalizeNorwegianSpeech('fiskemåke').compact);
    expect(normalizeNorwegianSpeech('skjur').compact)
      .toBe(normalizeNorwegianSpeech('skjære').compact);
    expect(normalizeNorwegianSpeech('skjura').compact)
      .toBe(normalizeNorwegianSpeech('skjære').compact);
    expect(normalizeNorwegianSpeech('sjura').compact)
      .toBe(normalizeNorwegianSpeech('skjære').compact);
    expect(normalizeNorwegianSpeech('skjorgauk').compact)
      .toBe(normalizeNorwegianSpeech('skjæregjøk').compact);
    expect(normalizeNorwegianSpeech('dvergdukkar').compact)
      .toBe(normalizeNorwegianSpeech('dvergdykker').compact);
    expect(normalizeNorwegianSpeech('gråflugesnappar').compact)
      .toBe(normalizeNorwegianSpeech('gråfluesnapper').compact);
    expect(normalizeNorwegianSpeech('tårnseglar').compact)
      .toBe(normalizeNorwegianSpeech('tårnseiler').compact);
    expect(normalizeNorwegianSpeech('kvitaugeand').compact)
      .toBe(normalizeNorwegianSpeech('hvitøyeand').compact);
    expect(normalizeNorwegianSpeech('grankrossnebb').compact)
      .toBe(normalizeNorwegianSpeech('grankorsnebb').compact);

    // Dialekt- og feltnavn
    expect(normalizeNorwegianSpeech('sysvorta').compact)
      .toBe(normalizeNorwegianSpeech('svarttrost').compact);
    expect(normalizeNorwegianSpeech('talgtit').compact)
      .toBe(normalizeNorwegianSpeech('kjøttmeis').compact);
    expect(normalizeNorwegianSpeech('tiur').compact)
      .toBe(normalizeNorwegianSpeech('storfugl').compact);
    expect(normalizeNorwegianSpeech('røy').compact)
      .toBe(normalizeNorwegianSpeech('storfugl').compact);
    expect(normalizeNorwegianSpeech('århøne').compact)
      .toBe(normalizeNorwegianSpeech('orrfugl').compact);
    expect(normalizeNorwegianSpeech('storspue').compact)
      .toBe(normalizeNorwegianSpeech('storspove').compact);
    expect(normalizeNorwegianSpeech('lirjupe').compact)
      .toBe(normalizeNorwegianSpeech('lirype').compact);
    expect(normalizeNorwegianSpeech('ringduve').compact)
      .toBe(normalizeNorwegianSpeech('ringdue').compact);
    expect(normalizeNorwegianSpeech('havødn').compact)
      .toBe(normalizeNorwegianSpeech('havørn').compact);
    expect(normalizeNorwegianSpeech('raustrupe').compact)
      .toBe(normalizeNorwegianSpeech('rødstrupe').compact);

    // Ingen falske treff på delstrenger (småspove != småkpove, rødnebbterne != rørnebbterne, røyrdrum != storfugl)
    expect(normalizeNorwegianSpeech('småspove').compact).not.toContain('måk');
    expect(normalizeNorwegianSpeech('rødnebbterne').compact).not.toContain('ørn');
    expect(normalizeNorwegianSpeech('røyrdrum').compact)
      .toBe(normalizeNorwegianSpeech('rørdrum').compact);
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

  it('auto-velger art ved bokmåls-transkripsjon av nynorsk/dialekt i sesong (>80 % treffsikkerhet)', () => {
    const res = matchSpeciesTranscript('Løvsanger.', targets, { lang: 'nn', month: 6 });
    expect(res.topMatch).not.toBeNull();
    expect(res.topMatch.label).toBe('lauvsongar');
    expect(res.topMatch.item.taxonName).toBe('løvsanger');
    expect(res.topMatch.score).toBeGreaterThan(AUTO_SELECT_THRESHOLD);
    expect(res.autoSelect).toBe(true);
  });

  it('matcher underarter både på eget navn og latinsk underartsepitet', () => {
    const sub1 = matchSpeciesTranscript('brunsisik', targets, { lang: 'nn', month: 1 });
    expect(sub1.topMatch.item.scientificName).toBe('Acanthis flammea cabaret');
    expect(sub1.topMatch.item.isSub).toBe(true);
    expect(sub1.autoSelect).toBe(true);

    const sub2 = matchSpeciesTranscript('rødvingetrost coburni', targets, { lang: 'nn', month: 5 });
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

  it('vekter vanlige arter positivt, sjeldne arter negativt, og kråke over trane ved forveksling', () => {
    const score = 0.72;
    const wKjottmeis = computeSpeciesPriorAdjustment(646041, score);
    const wSvarttrost = computeSpeciesPriorAdjustment(561902, score);
    const wKrake = computeSpeciesPriorAdjustment(673176, score);
    const wKvinand = computeSpeciesPriorAdjustment(546661, score);
    const wTrane = computeSpeciesPriorAdjustment(133919, score);
    const wSvartterne = computeSpeciesPriorAdjustment(570, score);
    const wKveldsfalk = computeSpeciesPriorAdjustment(361, score);
    const wKaneland = computeSpeciesPriorAdjustment(3, score);

    expect(wKjottmeis).toBeGreaterThan(0);
    expect(wSvarttrost).toBeGreaterThan(0);
    expect(wKrake).toBeGreaterThan(0);
    expect(wKvinand).toBeGreaterThan(0);

    expect(wSvartterne).toBeLessThan(0);
    expect(wKveldsfalk).toBeLessThan(0);
    expect(wKaneland).toBeLessThan(0);

    expect(wKrake).toBeGreaterThan(wTrane);

    const priorTargets = buildAllSpeciesTargets([
      { norwegian: 'kråke', nynorsk: 'kråke', latin: 'Corvus corone', antallFunn: 673176 },
      { norwegian: 'trane', nynorsk: 'trane', latin: 'Grus grus', antallFunn: 133919 },
      { norwegian: 'kvinand', nynorsk: 'kvinand', latin: 'Bucephala clangula', antallFunn: 546661 },
      { norwegian: 'kaneland', nynorsk: 'kaneland', latin: 'Spatula cyanoptera', antallFunn: 3 },
      { norwegian: 'svarttrost', nynorsk: 'svarttrast', latin: 'Turdus merula', antallFunn: 561902 },
      { norwegian: 'svartterne', nynorsk: 'svartterne', latin: 'Chlidonias niger', antallFunn: 570 },
      { norwegian: 'aftenfalk', nynorsk: 'kveldsfalk', latin: 'Falco vespertinus', antallFunn: 361 },
    ], 'nn');

    // Ved forveksling mellom kråke og trane («kråne» / «tråke») skal kråke vinne klart
    const krane = matchSpeciesTranscript('kråne', priorTargets, { lang: 'nn', includeSubtaxa: false });
    expect(krane.topMatch.label).toBe('kråke');
    const trake = matchSpeciesTranscript('tråke', priorTargets, { lang: 'nn', includeSubtaxa: false });
    expect(trake.topMatch.label).toBe('kråke');

    // Eksakt uttalt sjelden art eller trane skal likevel vinne
    const eksaktKaneland = matchSpeciesTranscript('kaneland', priorTargets, { lang: 'nn', includeSubtaxa: false });
    expect(eksaktKaneland.topMatch.label).toBe('kaneland');
    const eksaktTrane = matchSpeciesTranscript('trane', priorTargets, { lang: 'nn', includeSubtaxa: false });
    expect(eksaktTrane.topMatch.label).toBe('trane');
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

describe('parseVoiceCommand (lokal kommando-parser)', () => {
  it('tolker antall, art og alder i samme utsagn uten å blande alderskode og antall', () => {
    const res1 = parseVoiceCommand('to gråmåsa 2k+');
    expect(res1.action).toBe('register');
    expect(res1.count).toBe(2);
    expect(res1.age).toBe('2K+');
    expect(res1.speciesQuery).toBe('gråmåsa');
    expect(res1.hasCommandModifiers).toBe(true);

    const res2 = parseVoiceCommand('gråmåse to k pluss');
    expect(res2.action).toBe('register');
    expect(res2.age).toBe('2K+');
    expect(res2.count).toBeNull();
    expect(res2.speciesQuery).toBe('gråmåse');
  });

  it('tolker add-, remove- og set_estimated-kommandoer med dialektformer', () => {
    const addRes = parseVoiceCommand('legg te fira gråmåsa');
    expect(addRes.action).toBe('add');
    expect(addRes.count).toBe(4);
    expect(addRes.speciesQuery).toBe('gråmåsa');

    const incRes = parseVoiceCommand('øk gråmåke med to');
    expect(incRes.action).toBe('add');
    expect(incRes.count).toBe(2);
    expect(incRes.speciesQuery).toBe('gråmåke');

    const tilRes = parseVoiceCommand('2 gråmåker til');
    expect(tilRes.action).toBe('add');
    expect(tilRes.count).toBe(2);
    expect(tilRes.speciesQuery).toBe('gråmåker');

    const remRes = parseVoiceCommand('fjern tre kråke');
    expect(remRes.action).toBe('remove');
    expect(remRes.isDeleteVerb).toBe(false);
    expect(remRes.count).toBe(3);
    expect(remRes.speciesQuery).toBe('kråke');

    const delRes = parseVoiceCommand('slett kråke');
    expect(delRes.action).toBe('remove');
    expect(delRes.isDeleteVerb).toBe(true);
    expect(delRes.count).toBeNull();
    expect(delRes.speciesQuery).toBe('kråke');

    const estRes = parseVoiceCommand('legg til at antal pilfink er estimert');
    expect(estRes.action).toBe('set_estimated');
    expect(estRes.estimated).toBe(true);
    expect(estRes.speciesQuery).toBe('pilfink');
  });

  it('tolker aktivitet og ca./estimert sammen med antall', () => {
    const actRes = parseVoiceCommand('tre kråke syngjande');
    expect(actRes.action).toBe('register');
    expect(actRes.count).toBe(3);
    expect(actRes.activity).toBe('Sang/spill, ikke hekking');
    expect(actRes.speciesQuery).toBe('kråke');

    const caRes = parseVoiceCommand('ca fem pilfink');
    expect(caRes.action).toBe('register');
    expect(caRes.estimated).toBe(true);
    expect(caRes.count).toBe(5);
    expect(caRes.speciesQuery).toBe('pilfink');
  });

  it('unngår falske positiver inne i sammensatte artsnavn', () => {
    const treta = parseVoiceCommand('tretåspett');
    expect(treta.count).toBeNull();
    expect(treta.speciesQuery).toBe('tretåspett');
    expect(treta.hasCommandModifiers).toBe(false);

    const skjegg = parseVoiceCommand('skjeggmeis');
    expect(skjegg.age).toBeNull();
    expect(skjegg.speciesQuery).toBe('skjeggmeis');

    const sang = parseVoiceCommand('sangsvane');
    expect(sang.activity).toBeNull();
    expect(sang.speciesQuery).toBe('sangsvane');

    const higre = parseVoiceCommand('gråhigre');
    expect(higre.speciesQuery).toBe('gråhigre');
    expect(normalizeNorwegianSpeech(higre.speciesQuery).compact)
      .toBe(normalizeNorwegianSpeech('gråhegre').compact);
  });
});

describe('artsgruppe-avgrensa talematching', () => {
  const AMFIBIUM_OG_REPTIL = [
    { id: 1590, norwegian: 'nordfirfisle', latin: 'Zootoca vivipara', speciesGroupId: '9', antallFunn: 42000 },
    { id: 1580, norwegian: 'buttsnutefrosk', latin: 'Rana temporaria', speciesGroupId: '9', antallFunn: 65000 },
    { id: 1581, norwegian: 'spissnutefrosk', latin: 'Rana arvalis', speciesGroupId: '9', antallFunn: 12000 },
    { id: 1582, norwegian: 'nordpadde', latin: 'Bufo bufo', speciesGroupId: '9', antallFunn: 35000 },
    { id: 1591, norwegian: 'stålorm', latin: 'Anguis fragilis', speciesGroupId: '9', antallFunn: 28000 },
    { id: 1592, norwegian: 'hoggorm', latin: 'Vipera berus', speciesGroupId: '9', antallFunn: 55000 },
    { id: 1570, norwegian: 'småsalamander', latin: 'Lissotriton vulgaris', speciesGroupId: '9', antallFunn: 19000 },
    { id: 1571, norwegian: 'storsalamander', latin: 'Triturus cristatus', speciesGroupId: '9', antallFunn: 11000 },
    // Fugl som ikkje skal få sleppa inn når me søkjer i gruppe '9'
    { id: 3655, norwegian: 'kjøttmeis', latin: 'Parus major', speciesGroupId: '8', antallFunn: 900000 },
  ];

  it('brukar fugledialektar berre i fuglemodus og ikkje i andre artsgrupper', () => {
    expect(normalizeNorwegianSpeech('tiur', { mode: 'species', speciesGroup: '8' }).compact)
      .toBe(normalizeNorwegianSpeech('storfugl', { mode: 'species', speciesGroup: '8' }).compact);
    expect(normalizeNorwegianSpeech('tiur', { mode: 'species', speciesGroup: '9' }).compact)
      .not.toBe(normalizeNorwegianSpeech('storfugl', { mode: 'species', speciesGroup: '9' }).compact);
    expect(normalizeNorwegianSpeech('liten salamander', { mode: 'species', speciesGroup: '9' }).compact)
      .toBe(normalizeNorwegianSpeech('småsalamander', { mode: 'species', speciesGroup: '9' }).compact);
  });

  it('filtrerer strengt bort artar frå andre artsgrupper og finn nordfirfisle ved fonetiske feilhøyringar', () => {
    const targets = buildAllSpeciesTargets(AMFIBIUM_OG_REPTIL, 'nn', { speciesGroupId: '9' });
    expect(targets.some((t) => t.norwegian === 'kjøttmeis')).toBe(false);
    expect(targets.every((t) => t.speciesGroupId === '9')).toBe(true);

    for (const feil of ['nordfirfisle', 'norfirfisle', 'nord fyrfisle', 'nordvirfisle']) {
      const res = matchSpeciesTranscript(feil, targets, {
        lang: 'nn',
        month: false,
        speciesGroup: '9',
        alwaysPickBest: false,
        minScore: 0.45,
      });
      expect(res.topMatch?.label).toBe('nordfirfisle');
      expect(res.autoSelect).toBe(true);
    }

    const salamander = matchSpeciesTranscript('liten salamander', targets, {
      lang: 'nn',
      month: false,
      speciesGroup: '9',
      alwaysPickBest: false,
      minScore: 0.45,
    });
    expect(salamander.topMatch?.label).toBe('småsalamander');

    // Namn frå andre artsgrupper skal gi 0 treff (ikkje falsk match)
    const fuglIAmfibie = matchSpeciesTranscript('kjøttmeis', AMFIBIUM_OG_REPTIL, {
      lang: 'nn',
      month: false,
      speciesGroup: '9',
      alwaysPickBest: false,
      minScore: 0.45,
    });
    expect(fuglIAmfibie.topMatch).toBeNull();
    expect(fuglIAmfibie.candidates).toEqual([]);
  });
});
