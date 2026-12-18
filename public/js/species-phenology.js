/**
 * species-phenology.js — Regel- og taksonomibasert sesongklassifisering for norske fuglearter.
 *
 * Gir myk sesongvekting (aldri hard blokkering) i offline talegjenkjenning for Kryss,
 * tilpasset kystnære forhold på Vestlandet der flere deltrekkere overvintrer,
 * kombinert med lokal sjeldenhets- og observasjonscache i appen.
 */

import { isSkjermingOnlyMessage } from './rarity.js';

export const SEASON_MULTIPLIERS = Object.freeze({
  IN_SEASON: 1.05,
  SHOULDER: 0.92,
  OUT_OF_SEASON: 0.78,
  RARE: 0.85,
});

// Nasjonal sjeldenhetsgrense (samme terskel som VANLIG_GRENSE i species-matcher.js)
export const NATIONAL_RARE_THRESHOLD = 1000;

const ALL_MONTHS = Object.freeze([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
const SUMMER_MONTHS = Object.freeze([4, 5, 6, 7, 8, 9]);
const EXTENDED_SUMMER_MONTHS = Object.freeze([4, 5, 6, 7, 8, 9, 10]);
const EARLY_SPRING_SUMMER_MONTHS = Object.freeze([3, 4, 5, 6, 7, 8, 9, 10]);
const WINTER_MONTHS = Object.freeze([10, 11, 12, 1, 2, 3, 4]);
const PASSAGE_MONTHS = Object.freeze([4, 5, 8, 9, 10]);
const PELAGIC_AUTUMN_MONTHS = Object.freeze([7, 8, 9, 10]);

/**
 * Beregner skuldermåneder (1 måned før og 1 måned etter aktive måneder).
 *
 * @param {readonly number[]} activeMonths
 * @returns {number[]}
 */
export function computeShoulderMonths(activeMonths) {
  const activeSet = new Set(activeMonths || []);
  if (activeSet.size === 0 || activeSet.size >= 12) return [];
  const shoulders = new Set();
  for (const m of activeSet) {
    const prev = m === 1 ? 12 : m - 1;
    const next = m === 12 ? 1 : m + 1;
    if (!activeSet.has(prev)) shoulders.add(prev);
    if (!activeSet.has(next)) shoulders.add(next);
  }
  return [...shoulders].sort((a, b) => a - b);
}

/**
 * Eksplisitte unntak og viktige vestlandske overvintrere / deltrekkere / underarter.
 * Nøkler kan være norsk navn (bokmål/nynorsk) eller vitenskapelig navn (små bokstaver).
 */
const RAW_OVERRIDES = [
  // --- Vestlandske overvintrere og helårsarter (unntak fra trekkfuglgrupper) ---
  { keys: ['fuglekonge', 'regulus regulus'], category: 'year_round', activeMonths: ALL_MONTHS },
  { keys: ['rødstrupe', 'raudstrupe', 'erithacus rubecula'], category: 'year_round', activeMonths: ALL_MONTHS },
  { keys: ['svarttrost', 'svarttrast', 'turdus merula'], category: 'year_round', activeMonths: ALL_MONTHS },
  { keys: ['gråtrost', 'gråtrast', 'turdus pilaris'], category: 'year_round', activeMonths: ALL_MONTHS },
  { keys: ['duetrost', 'duetrast', 'turdus viscivorus'], category: 'year_round', activeMonths: ALL_MONTHS },
  { keys: ['gjerdesmett', 'troglodytes troglodytes'], category: 'year_round', activeMonths: ALL_MONTHS },
  { keys: ['stær', 'stare', 'sturnus vulgaris'], category: 'year_round', activeMonths: ALL_MONTHS },
  { keys: ['gråhegre', 'ardea cinerea'], category: 'year_round', activeMonths: ALL_MONTHS },
  { keys: ['bokfink', 'fringilla coelebs'], category: 'year_round', activeMonths: ALL_MONTHS },
  { keys: ['svartstrupe', 'saxicola rubicola'], category: 'year_round', activeMonths: ALL_MONTHS },
  { keys: ['vintererle', 'motacilla cinerea'], category: 'year_round', activeMonths: ALL_MONTHS },
  { keys: ['vannrikse', 'vassrikse', 'rallus aquaticus'], category: 'year_round', activeMonths: ALL_MONTHS },
  { keys: ['skjærpiplerke', 'skjerpiplerke', 'anthus petrosus'], category: 'year_round', activeMonths: ALL_MONTHS },
  { keys: ['fossekall', 'cinclus cinclus'], category: 'year_round', activeMonths: ALL_MONTHS },
  { keys: ['brunsisik', 'acanthis cabaret', 'acanthis flammea cabaret'], category: 'year_round', activeMonths: ALL_MONTHS },

  // --- Overvintrende kystvadere på Vestlandet ---
  { keys: ['fjæreplytt', 'calidris maritima'], category: 'year_round', activeMonths: ALL_MONTHS },
  { keys: ['tjeld', 'haematopus ostralegus'], category: 'year_round', activeMonths: ALL_MONTHS },
  { keys: ['storspove', 'numenius arquata'], category: 'year_round', activeMonths: ALL_MONTHS },
  { keys: ['enkeltbekkasin', 'gallinago gallinago'], category: 'year_round', activeMonths: ALL_MONTHS },
  { keys: ['rugde', 'scolopax rusticola'], category: 'year_round', activeMonths: ALL_MONTHS },
  { keys: ['steinvender', 'steinvendar', 'arenaria interpres'], category: 'year_round', activeMonths: ALL_MONTHS },

  // --- Deltrekkere som av og til overvintrer langs kysten (skuldervekt 0.92 om vinteren) ---
  {
    keys: ['munk', 'sylvia atricapilla'],
    category: 'summer',
    activeMonths: [4, 5, 6, 7, 8, 9, 10, 11],
    shoulderMonths: [12, 1, 2, 3],
  },
  {
    keys: ['gransanger', 'gransongar', 'phylloscopus collybita'],
    category: 'summer',
    activeMonths: [3, 4, 5, 6, 7, 8, 9, 10, 11],
    shoulderMonths: [12, 1, 2],
  },
  {
    keys: ['phylloscopus collybita tristis', 'sibirgransanger'],
    category: 'passage',
    activeMonths: [9, 10, 11, 12],
    shoulderMonths: [1, 2, 3, 4],
  },
  {
    keys: ['jernspurv', 'jernsporv', 'prunella modularis'],
    category: 'summer',
    activeMonths: EARLY_SPRING_SUMMER_MONTHS,
    shoulderMonths: [11, 12, 1, 2],
  },
  {
    keys: ['svartrødstjert', 'svartraudstjert', 'phoenicurus ochruros'],
    category: 'summer',
    activeMonths: EARLY_SPRING_SUMMER_MONTHS,
    shoulderMonths: [11, 12, 1, 2],
  },
  {
    keys: ['svartryggerle', 'motacilla alba yarrellii'],
    category: 'summer',
    activeMonths: EARLY_SPRING_SUMMER_MONTHS,
    shoulderMonths: [2, 11],
  },
  {
    keys: ['vipe', 'vanellus vanellus'],
    category: 'summer',
    activeMonths: EARLY_SPRING_SUMMER_MONTHS,
    shoulderMonths: [11, 12, 1, 2],
  },
  {
    keys: ['sanglerke', 'songlerke', 'alauda arvensis'],
    category: 'summer',
    activeMonths: EARLY_SPRING_SUMMER_MONTHS,
    shoulderMonths: [11, 12, 1, 2],
  },
  {
    keys: ['trelerke', 'lullula arborea'],
    category: 'summer',
    activeMonths: EARLY_SPRING_SUMMER_MONTHS,
    shoulderMonths: [11, 12, 1, 2],
  },
  {
    keys: ['heipiplerke', 'anthus pratensis'],
    category: 'summer',
    activeMonths: EARLY_SPRING_SUMMER_MONTHS,
    shoulderMonths: [11, 12, 1, 2],
  },
  {
    keys: ['myrsnipe', 'calidris alpina'],
    category: 'passage',
    activeMonths: [3, 4, 5, 6, 7, 8, 9, 10, 11],
    shoulderMonths: [12, 1, 2],
  },

  // --- Vintergjester (typisk oktober–april) ---
  { keys: ['sidensvans', 'bombycilla garrulus'], category: 'winter', activeMonths: WINTER_MONTHS },
  { keys: ['fjellvåk', 'buteo lagopus'], category: 'winter', activeMonths: WINTER_MONTHS },
  { keys: ['praktærfugl', 'somateria spectabilis'], category: 'winter', activeMonths: WINTER_MONTHS },
  { keys: ['stellerand', 'stellersand', 'polysticta stelleri'], category: 'winter', activeMonths: WINTER_MONTHS },
  { keys: ['islom', 'is lom', 'gavia immer'], category: 'winter', activeMonths: WINTER_MONTHS },
  { keys: ['gulnebblom', 'gavia adamsii'], category: 'winter', activeMonths: WINTER_MONTHS },
  { keys: ['alkekonge', 'alle alle'], category: 'winter', activeMonths: WINTER_MONTHS },
  { keys: ['polarmåke', 'polarmåse', 'larus hyperboreus'], category: 'winter', activeMonths: WINTER_MONTHS },
  { keys: ['grønlandsmåke', 'grønlandsmåse', 'larus glaucoides'], category: 'winter', activeMonths: WINTER_MONTHS },
  { keys: ['ismåke', 'ismåse', 'pagophila eburnea'], category: 'winter', activeMonths: WINTER_MONTHS },
  { keys: ['polarlomvi', 'uria lomvia'], category: 'winter', activeMonths: WINTER_MONTHS },
  { keys: ['konglebit', 'pinicola enucleator'], category: 'winter', activeMonths: WINTER_MONTHS },
  { keys: ['bjørkefink', 'fringilla montifringilla'], category: 'winter', activeMonths: WINTER_MONTHS },
  { keys: ['snøspurv', 'snøsporv', 'plectrophenax nivalis'], category: 'winter', activeMonths: WINTER_MONTHS },
  { keys: ['lappfiskand', 'mergellus albellus'], category: 'winter', activeMonths: WINTER_MONTHS },
  { keys: ['havelle', 'clangula hyemalis'], category: 'winter', activeMonths: WINTER_MONTHS },
  { keys: ['varsler', 'varslar', 'lanius excubitor'], category: 'winter', activeMonths: WINTER_MONTHS },
  { keys: ['kvartbekkasin', 'lymnocryptes minimus'], category: 'winter', activeMonths: WINTER_MONTHS },

  // --- Trekkarter / gjennomtrekk langs kysten ---
  { keys: ['polarsnipe', 'calidris canutus'], category: 'passage', activeMonths: PASSAGE_MONTHS },
  { keys: ['sandløper', 'sandløpar', 'calidris alba'], category: 'passage', activeMonths: [4, 5, 8, 9, 10, 11] },
  { keys: ['tundrasnipe', 'calidris ferruginea'], category: 'passage', activeMonths: [5, 7, 8, 9, 10] },
  { keys: ['dvergsnipe', 'calidris minuta'], category: 'passage', activeMonths: [5, 7, 8, 9, 10] },
  { keys: ['tundralo', 'pluvialis squatarola'], category: 'passage', activeMonths: [4, 5, 8, 9, 10, 11] },
  {
    keys: ['lappspove', 'limosa lapponica'],
    category: 'passage',
    activeMonths: PASSAGE_MONTHS,
    shoulderMonths: [11, 12, 1, 2, 3, 6, 7],
  },
  { keys: ['kortnebbgås', 'anser brachyrhynchus'], category: 'passage', activeMonths: [3, 4, 5, 9, 10, 11] },
  { keys: ['ringgås', 'branta bernicla'], category: 'passage', activeMonths: [4, 5, 9, 10, 11] },
  { keys: ['gulbrynsanger', 'gulbrynsongar', 'phylloscopus inornatus'], category: 'passage', activeMonths: [9, 10, 11] },
  { keys: ['havsvale', 'hydrobates pelagicus'], category: 'passage', activeMonths: PELAGIC_AUTUMN_MONTHS },
  { keys: ['stormsvale', 'hydrobates leucorhous'], category: 'passage', activeMonths: PELAGIC_AUTUMN_MONTHS },
];

export const EXPLICIT_SEASON_OVERRIDES = new Map();
for (const entry of RAW_OVERRIDES) {
  const profile = Object.freeze({
    category: entry.category,
    activeMonths: Object.freeze([...entry.activeMonths]),
    shoulderMonths: Object.freeze(
      entry.shoulderMonths ? [...entry.shoulderMonths] : computeShoulderMonths(entry.activeMonths)
    ),
  });
  for (const key of entry.keys) {
    EXPLICIT_SEASON_OVERRIDES.set(key.toLowerCase().trim(), profile);
  }
}

// Sommer-slekter (trekkfugler april–september/oktober)
const SUMMER_GENERA = new Set([
  'phylloscopus',
  'sylvia',
  'curruca',
  'acrocephalus',
  'locustella',
  'hippolais',
  'hirundo',
  'delichon',
  'riparia',
  'ficedula',
  'muscicapa',
  'apus',
  'sterna',
  'sternula',
  'thalasseus',
  'chlidonias',
  'hydroprogne',
  'cuculus',
  'caprimulgus',
  'jynx',
  'oenanthe',
  'phoenicurus',
  'luscinia',
  'saxicola',
  'anthus',
  'motacilla',
  'tringa',
  'actitis',
  'charadrius',
  'pluvialis',
  'numenius',
  'limosa',
  'calidris',
  'phalaropus',
  'stercorarius',
  'pandion',
  'pernis',
  'crex',
  'porzana',
  'coturnix',
  'carpodacus',
]);

// Sommer-endelser på bokmål og nynorsk
const SUMMER_NAME_SUFFIXES = [
  'sanger',
  'songar',
  'svale',
  'fluesnapper',
  'flugesnappar',
  'seiler',
  'seglar',
  'terne',
  'snipe',
  'stilk',
  'spove',
  'bekkasin',
  'løper',
  'løpar',
  'piplerke',
  'erle',
  'skvett',
  'stjert',
  'lo',
  'jo',
];

// Enkeltarter som er klare sommergjester uten å treffe suffiksene over
const SUMMER_EXACT_NAMES = new Set([
  'gjøk',
  'gauk',
  'nattravn',
  'nattramn',
  'tornskate',
  'vendehals',
  'møller',
  'nattergal',
  'blåstrupe',
  'rosenfink',
  'vaktel',
  'åkerrikse',
  'myrrikse',
  'vepsevåk',
  'fiskeørn',
  'lerkefalk',
  'brushane',
  'boltit',
  'avosett',
  'knekkand',
  'lunde',
]);

// Tidlige vår-/høst-sommerfugler (mars–oktober, skulder februar/november)
const EXTENDED_SUMMER_EXACT_NAMES = new Set([
  'vipe',
  'trane',
  'sanglerke',
  'songlerke',
  'trelerke',
  'rødvingetrost',
  'raudvengtrast',
  'måltrost',
  'måltrast',
  'ringtrost',
  'ringtrast',
  'sildemåke',
  'sildemåse',
  'makrellterne',
  'rødnebbterne',
  'raudnebbterne',
  'heipiplerke',
  'skjeand',
  'skeiand',
  'sivhauk',
  'dvergfalk',
  'tårnfalk',
]);

// Helårs-endelser (standfugler)
const YEAR_ROUND_SUFFIXES = [
  'meis',
  'kråke',
  'spett',
  'rype',
  'skrike',
  'skrikje',
];

const YEAR_ROUND_GENERA = new Set([
  'parus',
  'cyanistes',
  'periparus',
  'poecile',
  'lophophanes',
  'aegithalos',
  'sitta',
  'panurus',
  'corvus',
  'pica',
  'coloeus',
  'garrulus',
  'nucifraga',
  'perisoreus',
  'dendrocopos',
  'dryocopus',
  'picus',
  'dryobates',
  'picoides',
  'lagopus',
  'tetrao',
  'lyrurus',
  'tetrastes',
  'phasianus',
]);

function normalizeKey(str) {
  return String(str || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function baseNorwegianName(str) {
  const clean = normalizeKey(str);
  if (!clean) return '';
  const commaIdx = clean.indexOf(',');
  return commaIdx >= 0 ? clean.slice(0, commaIdx).trim() : clean;
}

function extractLatinParts(species) {
  const rawLatin = normalizeKey(
    species?.latin ||
    species?.scientificName ||
    species?.latinName ||
    species?.raw?.scientificName ||
    species?.raw?.latin ||
    ''
  );
  if (!rawLatin) return { full: '', binomial: '', genus: '' };
  const parts = rawLatin.split(' ').filter(Boolean);
  return {
    full: parts.join(' '),
    binomial: parts.length >= 2 ? `${parts[0]} ${parts[1]}` : parts[0],
    genus: parts[0] || '',
  };
}

function extractEffectiveAntallFunn(species) {
  if (!species) return null;
  if (typeof species.parentAntallFunn === 'number' && !Number.isNaN(species.parentAntallFunn)) {
    return species.parentAntallFunn;
  }
  const isSub = Boolean(species.isSubspecies || species.isSub || species.raw?.isSub);
  const direct = typeof species.antallFunn === 'number'
    ? species.antallFunn
    : (typeof species.raw?.antallFunn === 'number' ? species.raw.antallFunn : null);
  if (isSub && (direct === 0 || direct === null)) {
    return null;
  }
  return direct;
}

function extractTaxonIds(species) {
  const ids = [];
  for (const cand of [
    species?.taxonId,
    species?.id,
    species?.raw?.taxonId,
    species?.raw?.id,
    species?.raw?.parentId,
  ]) {
    if (cand !== undefined && cand !== null && String(cand).trim() !== '') {
      const s = String(cand).trim();
      if (!s.startsWith('sp:') && !s.startsWith('sub:')) {
        ids.push(s);
      }
    }
  }
  return ids;
}

/**
 * Klassifiserer en art eller underart med sesongprofil ('year_round' | 'summer' | 'winter' | 'passage' | 'rare')
 * basert på eksisterende lokalitets-/sjeldenhetscache, eksplisitte vestlandsunntak og taksonomiske regler.
 *
 * @param {object|string} species
 * @param {{
 *   locallyConfirmedTaxonIds?: Set<string>|string[],
 *   locallyConfirmedNames?: Set<string>|string[],
 *   locallyRareTaxonIds?: Set<string>|string[],
 * }} [context]
 */
export function getSpeciesSeasonProfile(species, context = {}) {
  const spObj = typeof species === 'string' ? { norwegian: species } : (species || {});

  const fullNb = normalizeKey(spObj.norwegian || spObj.taxonName || spObj.nameNob || spObj.raw?.taxonName || spObj.label || '');
  const fullNn = normalizeKey(spObj.nynorsk || spObj.nameNno || spObj.raw?.nynorsk || '');
  const parentNb = baseNorwegianName(spObj.parentNor || fullNb);
  const parentNn = baseNorwegianName(spObj.parentNynorsk || fullNn);
  const { full: fullLatin, binomial, genus } = extractLatinParts(spObj);

  const confirmedIds = context?.locallyConfirmedTaxonIds instanceof Set
    ? context.locallyConfirmedTaxonIds
    : new Set((context?.locallyConfirmedTaxonIds || []).map(String));
  const confirmedNames = context?.locallyConfirmedNames instanceof Set
    ? context.locallyConfirmedNames
    : new Set((context?.locallyConfirmedNames || []).map((n) => baseNorwegianName(n)));
  const localRareIds = context?.locallyRareTaxonIds instanceof Set
    ? context.locallyRareTaxonIds
    : new Set((context?.locallyRareTaxonIds || []).map(String));

  const taxonIds = extractTaxonIds(spObj);
  const locallyConfirmed =
    taxonIds.some((id) => confirmedIds.has(id)) ||
    (parentNb && confirmedNames.has(parentNb)) ||
    (parentNn && confirmedNames.has(parentNn));
  const locallyFlaggedRare = !locallyConfirmed && taxonIds.some((id) => localRareIds.has(id));

  const effectiveFunn = extractEffectiveAntallFunn(spObj);
  const isNationalRarity = typeof effectiveFunn === 'number' && effectiveFunn < NATIONAL_RARE_THRESHOLD;

  // 1. Eksplisitt oppslag på fullt navn / trinomial (underart), deretter hovedart / binomial
  const lookupKeys = [fullLatin, fullNb, fullNn, binomial, parentNb, parentNn].filter(Boolean);
  let matchedRule = null;
  let ruleSource = 'default_year_round';

  for (const key of lookupKeys) {
    const ov = EXPLICIT_SEASON_OVERRIDES.get(key);
    if (ov) {
      matchedRule = ov;
      ruleSource = 'override';
      break;
    }
  }

  // 2. Taksonomiske / navnebaserte regler dersom ikke i override-tabellen
  if (!matchedRule) {
    const namesToCheck = [parentNb, parentNn].filter(Boolean);

    if (namesToCheck.some((n) => EXTENDED_SUMMER_EXACT_NAMES.has(n))) {
      matchedRule = {
        category: 'summer',
        activeMonths: EXTENDED_SUMMER_MONTHS,
        shoulderMonths: computeShoulderMonths(EXTENDED_SUMMER_MONTHS),
      };
      ruleSource = 'extended_summer';
    } else if (
      namesToCheck.some((n) => SUMMER_EXACT_NAMES.has(n)) ||
      namesToCheck.some((n) => SUMMER_NAME_SUFFIXES.some((suf) => n.endsWith(suf) && n.length > suf.length)) ||
      (genus && SUMMER_GENERA.has(genus))
    ) {
      matchedRule = {
        category: 'summer',
        activeMonths: SUMMER_MONTHS,
        shoulderMonths: computeShoulderMonths(SUMMER_MONTHS),
      };
      ruleSource = 'taxonomic_summer';
    } else if (
      namesToCheck.some((n) => YEAR_ROUND_SUFFIXES.some((suf) => n.endsWith(suf))) ||
      (genus && YEAR_ROUND_GENERA.has(genus))
    ) {
      matchedRule = {
        category: 'year_round',
        activeMonths: ALL_MONTHS,
        shoulderMonths: [],
      };
      ruleSource = 'taxonomic_year_round';
    } else {
      matchedRule = {
        category: 'year_round',
        activeMonths: ALL_MONTHS,
        shoulderMonths: [],
      };
    }
  }

  // 3. Nasjonal sjeldenhet / streiffugl eller lokalt AO-sjeldenhetsflagg (med mindre lokalt bekreftet på stedet)
  if (!locallyConfirmed && (isNationalRarity || locallyFlaggedRare)) {
    return {
      category: 'rare',
      phenologyCategory: matchedRule.category,
      activeMonths: [...matchedRule.activeMonths],
      shoulderMonths: [...matchedRule.shoulderMonths],
      locallyConfirmed: false,
      locallyFlaggedRare,
      isNationalRarity,
      rule: locallyFlaggedRare ? 'local_rarity_cache' : 'national_rarity',
    };
  }

  return {
    category: matchedRule.category,
    phenologyCategory: matchedRule.category,
    activeMonths: [...matchedRule.activeMonths],
    shoulderMonths: [...matchedRule.shoulderMonths],
    locallyConfirmed,
    locallyFlaggedRare,
    isNationalRarity,
    rule: locallyConfirmed ? 'local_confirmed' : ruleSource,
  };
}

/**
 * Beregner myk sesongmultiplikator (1.05 / 0.92 / 0.85 / 0.78) for en gitt observasjonsmåned (1–12).
 *
 * @param {object|string} speciesOrProfile
 * @param {number} month - Observasjonsmåned (1–12)
 * @param {object} [context]
 * @returns {{
 *   multiplier: number,
 *   status: 'in_season' | 'shoulder' | 'out_of_season' | 'rare',
 *   category: 'year_round' | 'summer' | 'winter' | 'passage' | 'rare',
 *   locallyConfirmed: boolean,
 * }}
 */
export function evaluateSpeciesSeasonality(speciesOrProfile, month, context = {}) {
  const profile = speciesOrProfile && Array.isArray(speciesOrProfile.activeMonths) && speciesOrProfile.category
    ? speciesOrProfile
    : getSpeciesSeasonProfile(speciesOrProfile, context);

  const m = Number(month);
  if (!Number.isInteger(m) || m < 1 || m > 12) {
    return {
      multiplier: 1.0,
      status: 'in_season',
      category: profile.category,
      locallyConfirmed: Boolean(profile.locallyConfirmed),
    };
  }

  if (profile.locallyConfirmed) {
    return {
      multiplier: SEASON_MULTIPLIERS.IN_SEASON,
      status: 'in_season',
      category: profile.category,
      locallyConfirmed: true,
    };
  }

  if (profile.category === 'rare') {
    return {
      multiplier: SEASON_MULTIPLIERS.RARE,
      status: 'rare',
      category: 'rare',
      locallyConfirmed: false,
    };
  }

  if (profile.category === 'year_round' || profile.activeMonths.includes(m)) {
    return {
      multiplier: SEASON_MULTIPLIERS.IN_SEASON,
      status: 'in_season',
      category: profile.category,
      locallyConfirmed: false,
    };
  }

  if (profile.shoulderMonths.includes(m)) {
    return {
      multiplier: SEASON_MULTIPLIERS.SHOULDER,
      status: 'shoulder',
      category: profile.category,
      locallyConfirmed: false,
    };
  }

  return {
    multiplier: SEASON_MULTIPLIERS.OUT_OF_SEASON,
    status: 'out_of_season',
    category: profile.category,
    locallyConfirmed: false,
  };
}

/**
 * Leser eksisterende lokalitets- og sjeldenhetskontekst fra appState og localStorage
 * uten nettverkskall (bruker aktive observasjoner på valgt lokalitet + ao_rarity_cache_v1).
 *
 * @param {{
 *   siteId?: string|number|null,
 *   placeName?: string,
 *   areas?: string|null,
 *   month?: number,
 *   observations?: Array<object>,
 *   storage?: Storage,
 * }} [options]
 */
export function readLocalSeasonalContext(options = {}) {
  const locallyConfirmedTaxonIds = new Set();
  const locallyConfirmedNames = new Set();
  const locallyRareTaxonIds = new Set();
  const localPromptNames = [];

  const store = options.storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
  const month = Number(options.month) || (new Date().getMonth() + 1);

  let siteId = options.siteId != null && String(options.siteId).trim() !== ''
    ? String(options.siteId).trim()
    : '';
  let placeName = normalizeKey(options.placeName || '');

  if ((!siteId || !placeName) && store) {
    try {
      const rawPlace = store.getItem('current_place_v1');
      if (rawPlace) {
        const parsed = JSON.parse(rawPlace);
        if (!siteId && parsed?.placeId) siteId = String(parsed.placeId).trim();
        if (!placeName && parsed?.placeName) placeName = normalizeKey(parsed.placeName);
      }
    } catch {
      // Ignorer ugyldig JSON
    }
  }

  // 1. Arter som allerede er registrert på aktiv lokalitet i observasjonslista
  let obsList = Array.isArray(options.observations) ? options.observations : null;
  if (!obsList && store) {
    try {
      const rawObs = store.getItem('fugleobservasjoner_v1');
      if (rawObs) {
        const parsed = JSON.parse(rawObs);
        obsList = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.observations) ? parsed.observations : []);
      }
    } catch {
      obsList = [];
    }
  }

  if (Array.isArray(obsList)) {
    for (const obs of obsList) {
      if (!obs || obs.rarityWarning) continue;
      const obsPlaceId = obs.placeId != null ? String(obs.placeId).trim() : '';
      const obsPlaceName = normalizeKey(obs.placeName || '');
      const sameSite =
        (siteId && obsPlaceId && siteId === obsPlaceId) ||
        (placeName && obsPlaceName && placeName === obsPlaceName);
      if (!sameSite) continue;

      const sp = obs.species || {};
      const tid = sp.taxonId ?? sp.id;
      if (tid != null && String(tid).trim() !== '') {
        locallyConfirmedTaxonIds.add(String(tid).trim());
      }
      const nob = baseNorwegianName(sp.taxonName || sp.nameNob || '');
      const nno = baseNorwegianName(sp.nynorsk || sp.nameNno || '');
      if (nob) locallyConfirmedNames.add(nob);
      if (nno) locallyConfirmedNames.add(nno);
      const displayName = (sp.nynorsk || sp.nameNno || sp.taxonName || '').split(',')[0].trim();
      if (displayName && !localPromptNames.includes(displayName)) {
        localPromptNames.push(displayName);
      }
    }
  }

  // 2. Lokalt hurtigbufret AO-sjeldenhetsvalidering (ao_rarity_cache_v1 + ao_site_areas_v1)
  if (store && siteId) {
    try {
      let areas = typeof options.areas === 'string' && options.areas.trim() ? options.areas.trim() : '';
      if (!areas) {
        const rawAreas = store.getItem('ao_site_areas_v1');
        if (rawAreas) {
          const areaMap = JSON.parse(rawAreas);
          if (areaMap && typeof areaMap === 'object' && areaMap[siteId]) {
            areas = String(areaMap[siteId]).trim();
          }
        }
      }

      const rawRarity = store.getItem('ao_rarity_cache_v1');
      if (rawRarity) {
        const cache = JSON.parse(rawRarity);
        const sitePrefix = `site:${siteId}::`;
        const areaPrefix = areas ? `areas:${areas}::` : '';

        for (const [key, entry] of Object.entries(cache || {})) {
          let rest = '';
          if (key.startsWith(sitePrefix)) {
            rest = key.slice(sitePrefix.length);
          } else if (areaPrefix && key.startsWith(areaPrefix)) {
            rest = key.slice(areaPrefix.length);
          } else {
            continue;
          }

          const parts = rest.split('::');
          if (parts.length !== 2) continue;
          const [taxonId, dateStr] = parts;
          const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr || '');
          if (!dateMatch) continue;
          const entryMonth = Number(dateMatch[2]);
          if (entryMonth !== month) continue;

          const hasRarityWarning = Boolean(
            entry && entry.warning
            && (entry.warning.Header || entry.warning.Body || typeof entry.warning === 'string')
            && !isSkjermingOnlyMessage(entry.warning)
          );
          if (entry && (!entry.warning || !hasRarityWarning)) {
            locallyConfirmedTaxonIds.add(String(taxonId));
          } else if (hasRarityWarning) {
            locallyRareTaxonIds.add(String(taxonId));
          }
        }
      }
    } catch {
      // Ignorer cache-feil
    }
  }

  return {
    month,
    siteId,
    placeName,
    locallyConfirmedTaxonIds,
    locallyConfirmedNames,
    locallyRareTaxonIds,
    localPromptNames,
  };
}

/**
 * Utvidet frøbasseng av fonetisk krevende norske fuglenavn (kj/skj/gj/æ/ø/å og sammensatte ledd)
 * på tvers av sesonger. Filtreres dynamisk per måned til ~50 arter for Whisper initial_prompt.
 */
export const SEASONAL_SEED_SPECIES_POOL = Object.freeze([
  // Fonetisk krevende helårsarter & vestlandske overvintrere
  { name: 'kjøttmeis', latin: 'Parus major' },
  { name: 'blåmeis', latin: 'Cyanistes caeruleus' },
  { name: 'svartmeis', latin: 'Periparus ater' },
  { name: 'spettmeis', latin: 'Sitta europaea' },
  { name: 'stjertmeis', latin: 'Aegithalos caudatus' },
  { name: 'kråke', latin: 'Corvus corone' },
  { name: 'skjære', latin: 'Pica pica' },
  { name: 'nøtteskrike', latin: 'Garrulus glandarius' },
  { name: 'gråspurv', latin: 'Passer domesticus' },
  { name: 'gulspurv', latin: 'Emberiza citrinella' },
  { name: 'sivspurv', latin: 'Emberiza schoeniclus' },
  { name: 'svarttrost', latin: 'Turdus merula' },
  { name: 'gråtrost', latin: 'Turdus pilaris' },
  { name: 'rødstrupe', latin: 'Erithacus rubecula' },
  { name: 'gjerdesmett', latin: 'Troglodytes troglodytes' },
  { name: 'fuglekonge', latin: 'Regulus regulus' },
  { name: 'bokfink', latin: 'Fringilla coelebs' },
  { name: 'grønnfink', latin: 'Chloris chloris' },
  { name: 'grønnsisik', latin: 'Spinus spinus' },
  { name: 'gråsisik', latin: 'Acanthis flammea' },
  { name: 'stillits', latin: 'Carduelis carduelis' },
  { name: 'dompap', latin: 'Pyrrhula pyrrhula' },
  { name: 'stær', latin: 'Sturnus vulgaris' },
  { name: 'ringdue', latin: 'Columba palumbus' },
  { name: 'flaggspett', latin: 'Dendrocopos major' },
  { name: 'grønnspett', latin: 'Picus viridis' },
  { name: 'kattugle', latin: 'Strix aluco' },
  { name: 'havørn', latin: 'Haliaeetus albicilla' },
  { name: 'spurvehauk', latin: 'Accipiter nisus' },
  { name: 'gråhegre', latin: 'Ardea cinerea' },
  { name: 'storskarv', latin: 'Phalacrocorax carbo' },
  { name: 'gråmåke', latin: 'Larus argentatus' },
  { name: 'fiskemåke', latin: 'Larus canus' },
  { name: 'hettemåke', latin: 'Chroicocephalus ridibundus' },
  { name: 'svartbak', latin: 'Larus marinus' },
  { name: 'stokkand', latin: 'Anas platyrhynchos' },
  { name: 'krikkand', latin: 'Anas crecca' },
  { name: 'kvinand', latin: 'Bucephala clangula' },
  { name: 'ærfugl', latin: 'Somateria mollissima' },
  { name: 'svartand', latin: 'Melanitta nigra' },
  { name: 'sjøorre', latin: 'Melanitta fusca' },
  { name: 'siland', latin: 'Mergus serrator' },
  { name: 'sangsvane', latin: 'Cygnus cygnus' },
  { name: 'dvergdykkar', latin: 'Tachybaptus ruficollis' },
  { name: 'tjeld', latin: 'Haematopus ostralegus' },
  { name: 'fjæreplytt', latin: 'Calidris maritima' },
  { name: 'storspove', latin: 'Numenius arquata' },
  { name: 'enkeltbekkasin', latin: 'Gallinago gallinago' },
  { name: 'skjærpiplerke', latin: 'Anthus petrosus' },

  // Vintergjester (prioriteres høyt okt–apr, utelates midtsommers)
  { name: 'sidensvans', latin: 'Bombycilla garrulus' },
  { name: 'fjellvåk', latin: 'Buteo lagopus' },
  { name: 'alkekonge', latin: 'Alle alle' },
  { name: 'islom', latin: 'Gavia immer' },
  { name: 'gulnebblom', latin: 'Gavia adamsii' },
  { name: 'praktærfugl', latin: 'Somateria spectabilis' },
  { name: 'stellerand', latin: 'Polysticta stelleri' },
  { name: 'polarmåke', latin: 'Larus hyperboreus' },
  { name: 'grønlandsmåke', latin: 'Larus glaucoides' },
  { name: 'konglebit', latin: 'Pinicola enucleator' },
  { name: 'bjørkefink', latin: 'Fringilla montifringilla' },
  { name: 'snøspurv', latin: 'Plectrophenax nivalis' },
  { name: 'havelle', latin: 'Clangula hyemalis' },
  { name: 'lappfiskand', latin: 'Mergellus albellus' },
  { name: 'varsler', latin: 'Lanius excubitor' },

  // Sommer- og trekkfugler (prioriteres høyt vår/sommer/høst, filtreres ut midtvinters)
  { name: 'lauvsongar', latin: 'Phylloscopus trochilus' },
  { name: 'gransanger', latin: 'Phylloscopus collybita' },
  { name: 'hagesanger', latin: 'Sylvia borin' },
  { name: 'munk', latin: 'Sylvia atricapilla' },
  { name: 'sivsanger', latin: 'Acrocephalus schoenobaenus' },
  { name: 'møller', latin: 'Curruca curruca' },
  { name: 'svarthvit fluesnapper', latin: 'Ficedula hypoleuca' },
  { name: 'gråfluesnapper', latin: 'Muscicapa striata' },
  { name: 'låvesvale', latin: 'Hirundo rustica' },
  { name: 'taksvale', latin: 'Delichon urbicum' },
  { name: 'tårnseiler', latin: 'Apus apus' },
  { name: 'rødstjert', latin: 'Phoenicurus phoenicurus' },
  { name: 'steinskvett', latin: 'Oenanthe oenanthe' },
  { name: 'buskskvett', latin: 'Saxicola rubetra' },
  { name: 'linerle', latin: 'Motacilla alba' },
  { name: 'heipiplerke', latin: 'Anthus pratensis' },
  { name: 'trepiplerke', latin: 'Anthus trivialis' },
  { name: 'rødvingetrost', latin: 'Turdus iliacus' },
  { name: 'måltrost', latin: 'Turdus philomelos' },
  { name: 'sildemåke', latin: 'Larus fuscus' },
  { name: 'makrellterne', latin: 'Sterna hirundo' },
  { name: 'rødnebbterne', latin: 'Sterna paradisaea' },
  { name: 'strandsnipe', latin: 'Actitis hypoleucos' },
  { name: 'rødstilk', latin: 'Tringa totanus' },
  { name: 'gluttsnipe', latin: 'Tringa nebularia' },
  { name: 'sandlo', latin: 'Charadrius hiaticula' },
  { name: 'heilo', latin: 'Pluvialis apricaria' },
  { name: 'vipe', latin: 'Vanellus vanellus' },
  { name: 'gjøk', latin: 'Cuculus canorus' },
  { name: 'vendehals', latin: 'Jynx torquilla' },
  { name: 'polarsnipe', latin: 'Calidris canutus' },
  { name: 'myrsnipe', latin: 'Calidris alpina' },
]);

/**
 * Bygger en sesongtilpasset frøliste (~50 arter) for Whisper initial_prompt.
 * Prioriterer:
 *  1. Ekstra / lokalt observerte arter på aktiv lokalitet
 *  2. Sesongspesifikke arter som er i sesong nå (sommer-, vinter- eller trekkarter)
 *  3. Fonetisk krevende helårsarter
 *  4. Skuldermåneds-arter ved behov (aldri arter helt utenfor sesong)
 *
 * @param {{
 *   month: number,
 *   extraNames?: string[],
 *   localSpeciesNames?: string[],
 *   maxNames?: number,
 * }} options
 * @returns {string[]}
 */
export function buildSeasonalSpeciesSeedNames(options = {}) {
  const month = Number(options.month) || (new Date().getMonth() + 1);
  const cap = Math.max(1, Math.min(55, Number(options.maxNames) || 50));
  const seen = new Set();
  const result = [];

  const pushUnique = (rawName) => {
    const clean = String(rawName || '').trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    result.push(clean);
  };

  for (const name of [...(options.localSpeciesNames || []), ...(options.extraNames || [])]) {
    if (result.length >= cap) break;
    pushUnique(name);
  }

  const seasonalInSeason = [];
  const yearRoundInSeason = [];
  const shoulderList = [];

  for (const entry of SEASONAL_SEED_SPECIES_POOL) {
    const profile = getSpeciesSeasonProfile({ norwegian: entry.name, latin: entry.latin });
    const ev = evaluateSpeciesSeasonality(profile, month);
    if (ev.status === 'in_season') {
      if (profile.category !== 'year_round') {
        seasonalInSeason.push(entry.name);
      } else {
        yearRoundInSeason.push(entry.name);
      }
    } else if (ev.status === 'shoulder') {
      shoulderList.push(entry.name);
    }
  }

  for (const name of [...seasonalInSeason, ...yearRoundInSeason, ...shoulderList]) {
    if (result.length >= cap) break;
    pushUnique(name);
  }

  return result;
}
