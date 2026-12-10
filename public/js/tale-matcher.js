/**
 * tale-matcher.js — Norsk dialekt-/nynorsk-/bokmålsnormalisering og fuzzy-matching.
 *
 * Brukes etter NB-Whisper-transkripsjon (og Web Speech fallback) for å finne riktig
 * fugleart/underart (Modus A, hele basen på 600+ arter/underarter) eller lokalitet
 * (Modus B, alle lokale/nedlastede lokaliteter).
 *
 * Håndterer vanlige nynorsk/bokmål/vestlandsdialekt-ekvivalenser (au/ø, ei/e, øy/ø,
 * -ar/-er, -a/-en/-o, doble konsonanter, særskriving av sammensatte ord, og typiske
 * fuglestammer som song/sang, veng/ving, trast/trost, måse/måke, kvit/hvit).
 */

import {
    SEASON_MULTIPLIERS,
    getSpeciesSeasonProfile,
    evaluateSpeciesSeasonality,
    readLocalSeasonalContext,
    buildSeasonalSpeciesSeedNames,
} from './species-phenology.js?v=v1.75.25';

export {
    SEASON_MULTIPLIERS,
    getSpeciesSeasonProfile,
    evaluateSpeciesSeasonality,
    readLocalSeasonalContext,
    buildSeasonalSpeciesSeedNames,
};

export const AUTO_SELECT_THRESHOLD = 0.80;
export const MIN_CANDIDATE_SCORE = 0.42;
export const MAX_CANDIDATES = 4;

/**
 * Fjerner ledende og avsluttende tegnsetting (spesielt punktum som Whisper ofte setter til slutt)
 * og kollapser mellomrom til ren visningstekst.
 *
 * @param {string} rawText
 * @returns {string}
 */
export function cleanTranscriptText(rawText) {
    return String(rawText || '')
        .normalize('NFC')
        .replace(/^[\s.,!?;:…"'«»()[\]{}]+/g, '')
        .replace(/[\s.,!?;:…"'«»()[\]{}]+$/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * Enkle og raske bokmål/nynorsk-navnehjelpere for underarter (selvstendige for å unngå sirkulær kobling).
 */
function formatSubspeciesBokmal(rawSubName, parentNb) {
    const sub = String(rawSubName || '').trim();
    if (!sub) return '';
    if (parentNb && sub.toLowerCase().includes(parentNb.toLowerCase())) return sub;
    return sub;
}

function formatSubspeciesNynorsk(rawSubName, parentNb, parentNn) {
    const sub = String(rawSubName || '').trim();
    if (!sub) return '';
    if (parentNb && parentNn && parentNb.toLowerCase() !== parentNn.toLowerCase()) {
        const escaped = parentNb.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp(escaped, 'i');
        if (re.test(sub)) {
            return sub.replace(re, parentNn);
        }
    }
    return sub
        .replace(/sanger\b/gi, 'songar')
        .replace(/trost\b/gi, 'trast')
        .replace(/måke\b/gi, 'måse')
        .replace(/hvit/gi, 'kvit')
        .replace(/rød/gi, 'raud');
}

/**
 * Innledende fyllord/artikler som ofte sniker seg med i muntlig tale.
 */
const LEADING_FILLER_RE = /^(?:det\s+er|eg\s+ser|jeg\s+ser|eg\s+høyrer|jeg\s+hører|høyrer|hører|ser|ein|en|ei|et|på|ved|til|i)\s+/i;

/**
 * Normaliserer en norsk streng for dialekt-, nynorsk- og bokmålstolerant sammenligning.
 * Normaliseringen er symmetrisk: både transkripsjonen og mål-listen kjøres gjennom
 * samme funksjon, slik at «lauvsongar» og «løvsanger» gir identisk normalisert nøkkel.
 *
 * @param {string} rawText
 * @param {{ mode?: 'species' | 'locality' }} [options]
 * @returns {{ normalized: string, compact: string, tokens: string[] }}
 */
export function normalizeNorwegianSpeech(rawText, options = {}) {
    const mode = options.mode || 'species';
    let text = String(rawText || '')
        .toLowerCase()
        .normalize('NFC')
        .replace(/[.,!?;:"'«»()[\]{}…]/g, ' ')
        .replace(/[-–—/]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    if (!text) {
        return { normalized: '', compact: '', tokens: [] };
    }

    // Fjern eventuelle innledende fyllord så lenge det er igjen substans
    let prev;
    do {
        prev = text;
        const stripped = text.replace(LEADING_FILLER_RE, '').trim();
        if (stripped.length >= 2) {
            text = stripped;
        }
    } while (text !== prev);

    // Globale dialekt- og stammeekvivalenser som gjelder både arter og stedsnavn
    text = text
        .replace(/higr/g, 'hegr')
        .replace(/(?:hovud|hoved|håve|huve)/g, 'hode')
        .replace(/kvit/g, 'vit')
        .replace(/hvit/g, 'vit')
        .replace(/fjøre/g, 'fjere')
        .replace(/fjære/g, 'fjere');

    if (mode === 'species') {
        // Norske og vestlandske dialekt- og nynorsk/bokmål-varianter for fuglenavn
        // Kjøres før generelle diftong-/ortografireduksjoner (skj->sj, au->ø, æ->e) slik at reglene alltid treffer
        text = text
            // Hele dialekt- og feltnavn for vanlige arter (utvetydige)
            // Bruker (?<![a-zæøå]) / (?![a-zæøå]) fremfor \b slik at æ, ø og å håndteres som bokstaver
            .replace(/(?<![a-zæøå])(?:skjur|skjor|sjur|sjor|skat)[aeo]?(?:n|r|ne)?(?![a-zæøå])/g, 'skjære')
            .replace(/skjor(?=gauk|gjøk)/g, 'skjære')
            .replace(/(?<![a-zæøå])sysvort[ae]?n?(?![a-zæøå])/g, 'svarttrost')
            .replace(/(?<![a-zæøå])(?:talgtit+e?n?|talgokse?n?)(?![a-zæøå])/g, 'kjøttmeis')
            .replace(/(?<![a-zæøå])(?:tiur(?:en|ar|er)?|røy(?:a|en|er)?)(?![a-zæøå])/g, 'storfugl')
            .replace(/(?<![a-zæøå])(?:orrhane|orrhøne|århane|århøne|årfugl)(?:n|a|r|ne)?(?![a-zæøå])/g, 'orrfugl')
            .replace(/(?<![a-zæøå])korp(?:en|ar|er)?(?![a-zæøå])/g, 'ravn')
            .replace(/(?<![a-zæøå])bergugl[ae]?n?(?![a-zæøå])/g, 'hubro')
            .replace(/(?<![a-zæøå])(?:mek+regauk|mek+ergauk|horsgauk|hårsgauk)(?:en|ar|er)?(?![a-zæøå])/g, 'enkeltbekkasin')
            .replace(/(?<![a-zæøå])kvernkall(?:en|ar|er)?(?![a-zæøå])/g, 'fossekall')
            .replace(/(?<![a-zæøå])domherre(?:n|r)?(?![a-zæøå])/g, 'dompap')
            .replace(/(?<![a-zæøå])(?:grasand|gressand)(?:a|en)?(?![a-zæøå])/g, 'stokkand')
            .replace(/(?<![a-zæøå])(?:skit+trast|skit+trost)(?:en|a|ar|er)?(?![a-zæøå])/g, 'gråtrost')
            .replace(/(?<![a-zæøå])fjerepiplerke(?:n|a)?(?![a-zæøå])/g, 'skjærpiplerke')
            .replace(/(?<![a-zæøå])gjerdesmutt(?:en|ar|er)?(?![a-zæøå])/g, 'gjerdesmett')
            .replace(/(?<![a-zæøå])(?:kjeld|tjell|kjell)(?:en|a|ar|er)?(?![a-zæøå])/g, 'tjeld')
            .replace(/(?<![a-zæøå])(?:efugl|erfugl)(?:en|ar|er)?(?![a-zæøå])/g, 'ærfugl')
            // Produktive artsstammer (nynorsk, bokmål og dialekt)
            .replace(/(?:hove|høve|haud)/g, 'hode')
            .replace(/mås(?=[aeio]|(?![a-zæøå]))/g, 'måk')
            .replace(/vassong/g, 'vannsang')
            .replace(/vass/g, 'vann')
            .replace(/song/g, 'sang')
            .replace(/sporv/g, 'spurv')
            .replace(/vengje|vinge|veng/g, 'ving')
            .replace(/trast/g, 'trost')
            .replace(/gauk/g, 'gjøk')
            .replace(/stare/g, 'stær')
            .replace(/dukk/g, 'dykk')
            .replace(/fluge/g, 'flue')
            .replace(/segl/g, 'seil')
            .replace(/symje/g, 'svømme')
            .replace(/kross/g, 'kors')
            .replace(/(?<![a-zæøå])band(?=[a-zæøå])/g, 'bånd')
            .replace(/halsband/g, 'halsbånd')
            .replace(/ramn/g, 'ravn')
            .replace(/tjukk/g, 'tykk')
            .replace(/(?:auge|auga|øie)/g, 'øye')
            .replace(/skrikje/g, 'skrike')
            .replace(/(?:kyrkje|kjerk)/g, 'kirke')
            .replace(/tjuv/g, 'tyv')
            .replace(/skei/g, 'skje')
            .replace(/rjup[ae]/g, 'rype')
            .replace(/spu[ae]/g, 'spove')
            .replace(/duv[ae]/g, 'due')
            .replace(/fesk/g, 'fisk')
            .replace(/brøst/g, 'bryst')
            .replace(/jarn/g, 'jern')
            .replace(/bjerke/g, 'bjørke')
            .replace(/skau/g, 'skog')
            .replace(/rau(?!d)(?=[bcdfghjklmnpqrstvwxz])/g, 'raud')
            .replace(/ødn(?=[aeio]?n?(?![a-zæøå]))/g, 'ørn')
            .replace(/sval(?:er|u)/g, 'svale');
    } else {
        // Vanlige geografiske etterledd i norske og vestlandske stadnamn
        text = text
            .replace(/tjørn/g, 'tjern')
            .replace(/vatnet/g, 'vatn')
            .replace(/vannet/g, 'vatn')
            .replace(/vann(?=\b|\s)/g, 'vatn')
            .replace(/vikja/g, 'vik')
            .replace(/vika(?=\b|\s)/g, 'vik')
            .replace(/viken(?=\b|\s)/g, 'vik')
            .replace(/stranda/g, 'strand')
            .replace(/stranden/g, 'strand')
            .replace(/bukta/g, 'bukt')
            .replace(/bukten/g, 'bukt')
            .replace(/holmen/g, 'holm')
            .replace(/fjorden/g, 'fjord')
            .replace(/neset/g, 'nes')
            .replace(/odden/g, 'od')
            .replace(/myri/g, 'myr')
            .replace(/myra(?=\b|\s)/g, 'myr')
            .replace(/myren/g, 'myr')
            .replace(/øya(?=\b|\s)/g, 'ø')
            .replace(/øyen(?=\b|\s)/g, 'ø')
            .replace(/øyna(?=\b|\s)/g, 'ø');
    }

    // Generelle ortografiske og diftong-ekvivalenser på hele strengen
    text = text
        .replace(/skj/g, 'sj')
        .replace(/øy/g, 'ø')
        .replace(/au/g, 'ø')
        .replace(/ei/g, 'e')
        .replace(/æ/g, 'e');

    // Slå sammen doble konsonanter (f.eks. kjøttmeis -> kjøtmeis, stokkand -> stokand)
    text = text.replace(/([bcdfghjklmnpqrstvwxz])\1+/g, '$1');

    // Normaliser bøyingsendelser på hvert ord (kun når stammen har >= 3 tegn)
    const tokens = text
        .split(' ')
        .filter(Boolean)
        .map((word) => stripNorwegianSuffix(word, mode));

    const normalized = tokens.join(' ').trim();
    const compact = tokens.join('');

    return { normalized, compact, tokens };
}

/**
 * Fjerner vanlige bestemte og flertalls-/nynorsk-endelser på enkeltord.
 *
 * @param {string} word
 * @param {'species' | 'locality'} mode
 * @returns {string}
 */
function stripNorwegianSuffix(word, mode) {
    if (word.length <= 3) return word;

    // Lengste endelser først
    const suffixes = mode === 'locality'
        ? ['ane', 'ene', 'arne', 'erne', 'ar', 'er', 'en', 'et', 'a', 'o', 'e']
        : ['ane', 'ene', 'arne', 'erne', 'ar', 'er', 'en', 'et', 'a', 'e'];

    for (const suffix of suffixes) {
        if (word.endsWith(suffix) && word.length - suffix.length >= 3) {
            return word.slice(0, -suffix.length);
        }
    }
    return word;
}

/**
 * Beregner Levenshtein-redigeringsavstand mellom to strenger (O(m*n) tid, O(min(m,n)) minne).
 *
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function levenshteinDistance(a, b) {
    if (a === b) return 0;
    if (!a.length) return b.length;
    if (!b.length) return a.length;

    // Hold b som den korteste strengen for lavt minnebruk
    if (a.length < b.length) {
        const tmp = a;
        a = b;
        b = tmp;
    }

    const bLen = b.length;
    let prev = new Int32Array(bLen + 1);
    let curr = new Int32Array(bLen + 1);

    for (let j = 0; j <= bLen; j++) {
        prev[j] = j;
    }

    for (let i = 1; i <= a.length; i++) {
        curr[0] = i;
        const charA = a.charCodeAt(i - 1);
        for (let j = 1; j <= bLen; j++) {
            const cost = charA === b.charCodeAt(j - 1) ? 0 : 1;
            const del = prev[j] + 1;
            const ins = curr[j - 1] + 1;
            const sub = prev[j - 1] + cost;
            curr[j] = del < ins ? (del < sub ? del : sub) : (ins < sub ? ins : sub);
        }
        const swap = prev;
        prev = curr;
        curr = swap;
    }

    return prev[bLen];
}

const VOWELS = new Set(['a', 'e', 'i', 'o', 'u', 'y', 'æ', 'ø', 'å']);
const PHONETIC_PAIR_COSTS = new Map([
    // Stemt / ustemt par (nesten identiske ved hvisking og svak uttale)
    ['g:k', 0.25], ['k:g', 0.25],
    ['b:p', 0.25], ['p:b', 0.25],
    ['d:t', 0.25], ['t:d', 0.25],
    ['f:v', 0.25], ['v:f', 0.25],
    ['v:w', 0.15], ['w:v', 0.15],
    ['c:k', 0.15], ['k:c', 0.15],
    ['q:k', 0.15], ['k:q', 0.15],
    ['s:z', 0.20], ['z:s', 0.20],
    // Nære norske vokaler (inkludert vestlandsdialekt og Whisper-forvekslinger)
    ['a:å', 0.35], ['å:a', 0.35],
    ['o:å', 0.30], ['å:o', 0.30],
    ['o:u', 0.35], ['u:o', 0.35],
    ['o:ø', 0.35], ['ø:o', 0.35],
    ['u:ø', 0.35], ['ø:u', 0.35],
    ['u:y', 0.35], ['y:u', 0.35],
    ['y:ø', 0.35], ['ø:y', 0.35],
    ['e:i', 0.35], ['i:e', 0.35],
    ['e:ø', 0.40], ['ø:e', 0.40],
    ['a:e', 0.40], ['e:a', 0.40],
    ['i:y', 0.35], ['y:i', 0.35],
    // Likvider / nasaler / glidelyder
    ['l:r', 0.55], ['r:l', 0.55],
    ['m:n', 0.45], ['n:m', 0.45],
    ['g:j', 0.50], ['j:g', 0.50],
    ['i:j', 0.40], ['j:i', 0.40],
]);

function phoneticSubCost(a, b) {
    if (a === b) return 0;
    const pair = PHONETIC_PAIR_COSTS.get(`${a}:${b}`);
    if (pair !== undefined) return pair;
    if (VOWELS.has(a) && VOWELS.has(b)) return 0.55;
    return 1.0;
}

/**
 * Fonetisk vektet redigeringsavstand for norsk tale (tåler typiske forvekslinger
 * som k/g, p/b, t/d, a/å, ø/u og bortfall av stum h).
 *
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function phoneticEditDistance(a, b) {
    if (a === b) return 0;
    if (!a.length) return b.length;
    if (!b.length) return a.length;

    const bLen = b.length;
    let prev = new Float64Array(bLen + 1);
    let curr = new Float64Array(bLen + 1);

    for (let j = 1; j <= bLen; j++) {
        prev[j] = prev[j - 1] + (b[j - 1] === 'h' ? 0.5 : 1.0);
    }

    for (let i = 1; i <= a.length; i++) {
        const chA = a[i - 1];
        const delCost = chA === 'h' ? 0.5 : 1.0;
        curr[0] = prev[0] + delCost;
        for (let j = 1; j <= bLen; j++) {
            const chB = b[j - 1];
            const insCost = chB === 'h' ? 0.5 : 1.0;
            const sub = prev[j - 1] + phoneticSubCost(chA, chB);
            const del = prev[j] + delCost;
            const ins = curr[j - 1] + insCost;
            curr[j] = del < ins ? (del < sub ? del : sub) : (ins < sub ? ins : sub);
        }
        const swap = prev;
        prev = curr;
        curr = swap;
    }

    return prev[bLen];
}

/**
 * Lager grov norsk fonetisk nøkkel for bigram-sammenligning ved kraftig feilhørt tale
 * (f.eks. «Romspørrelse» vs «gråspurv»).
 *
 * @param {string} compact
 * @returns {string}
 */
function toPhoneticSkeleton(compact) {
    return compact
        .replace(/[gq]/g, 'k')
        .replace(/b/g, 'p')
        .replace(/d/g, 't')
        .replace(/[vw]/g, 'f')
        .replace(/z/g, 's')
        .replace(/[åo]/g, 'o')
        .replace(/[øy]/g, 'u')
        .replace(/[æi]/g, 'e')
        .replace(/h/g, '')
        .replace(/(.)\1+/g, '$1');
}

function bigramDiceScore(a, b) {
    if (a.length < 2 || b.length < 2) return 0;
    const counts = new Map();
    for (let i = 0; i < a.length - 1; i++) {
        const bg = a.slice(i, i + 2);
        counts.set(bg, (counts.get(bg) || 0) + 1);
    }
    let matches = 0;
    for (let i = 0; i < b.length - 1; i++) {
        const bg = b.slice(i, i + 2);
        const c = counts.get(bg) || 0;
        if (c > 0) {
            matches += 1;
            counts.set(bg, c - 1);
        }
    }
    return (2 * matches) / (a.length - 1 + (b.length - 1));
}

/**
 * Beregner en likhetsscore i [0, 1] mellom to ferdig normaliserte strenger/former.
 * Kombinerer eksakt/kompakt Levenshtein, norsk fonetisk redigeringsavstand,
 * fonetisk bigram-likhet, ord-basert likhet og presis delstreng-/prefikstreff.
 *
 * @param {{ normalized: string, compact: string, tokens: string[] }} queryNorm
 * @param {{ normalized: string, compact: string, tokens: string[] }} targetNorm
 * @param {string} [rawQueryLower='']
 * @param {string} [rawTargetLower='']
 * @returns {number}
 */
export function fuzzyScore(queryNorm, targetNorm, rawQueryLower = '', rawTargetLower = '') {
    if (!queryNorm.compact || !targetNorm.compact) return 0;

    if (rawQueryLower && rawTargetLower && rawQueryLower === rawTargetLower) {
        return 1.0;
    }
    if (queryNorm.compact === targetNorm.compact) {
        return 0.99;
    }

    // 1. Compact Levenshtein + norsk fonetisk redigeringsavstand
    const maxLen = Math.max(queryNorm.compact.length, targetNorm.compact.length);
    const dist = levenshteinDistance(queryNorm.compact, targetNorm.compact);
    const rawLevenshtein = Math.max(0, 1 - dist / maxLen);

    const phonDist = phoneticEditDistance(queryNorm.compact, targetNorm.compact);
    const phoneticSim = Math.max(0, 1 - phonDist / maxLen);

    // Gi fonetisk likhet høy vekt slik at f.eks. «Grake» -> «kråke» scorer høyt
    let score = Math.max(rawLevenshtein, rawLevenshtein * 0.25 + phoneticSim * 0.75);

    // 1b. Fonetisk bigram-likhet hjelper ved lengre feilhørte ord (f.eks. «Romspørrelse» -> «gråspurv»)
    if (queryNorm.compact.length >= 4 && targetNorm.compact.length >= 4) {
        const qSkel = toPhoneticSkeleton(queryNorm.compact);
        const tSkel = toPhoneticSkeleton(targetNorm.compact);
        const dice = bigramDiceScore(qSkel, tSkel);
        const blended = score * 0.6 + dice * 0.4;
        if (blended > score) {
            score = blended;
        }
    }

    // 2. Ord-nivå sammenligning når uttrykket har flere ord (f.eks. underarter eller stadnamn med kommune)
    if (queryNorm.tokens.length > 1 || targetNorm.tokens.length > 1) {
        const tokenScore = computeTokenSetScore(queryNorm.tokens, targetNorm.tokens);
        if (tokenScore > score) {
            score = score * 0.35 + tokenScore * 0.65;
        }
    }

    // 3. Hvis brukeren sa en setning som inneholder hele målnavnet som tydelig delstreng
    // (f.eks. «flokk med gråsisik» eller «ved melkevika nå»)
    if (
        queryNorm.compact.length > targetNorm.compact.length &&
        targetNorm.compact.length >= 4 &&
        queryNorm.normalized.includes(targetNorm.normalized)
    ) {
        const coverage = targetNorm.compact.length / queryNorm.compact.length;
        const phraseScore = 0.78 + Math.min(0.16, coverage * 0.22);
        if (phraseScore > score) {
            score = phraseScore;
        }
    }

    // 4. Prefiks-bonus hvis starten av ordet er helt lik (f.eks. korte avbrutte uttaler)
    if (
        queryNorm.compact.length >= 4 &&
        targetNorm.compact.startsWith(queryNorm.compact)
    ) {
        const prefixRatio = queryNorm.compact.length / targetNorm.compact.length;
        const prefixScore = 0.68 + prefixRatio * 0.28;
        if (prefixScore > score) {
            score = prefixScore;
        }
    }

    return Math.min(0.99, Math.max(0, score));
}

/**
 * Beregner symmetrisk token-likhet mellom to ordlister.
 *
 * @param {string[]} qTokens
 * @param {string[]} tTokens
 * @returns {number}
 */
function computeTokenSetScore(qTokens, tTokens) {
    if (!qTokens.length || !tTokens.length) return 0;

    let qSum = 0;
    for (const qt of qTokens) {
        let best = 0;
        for (const tt of tTokens) {
            if (qt === tt) {
                best = 1;
                break;
            }
            const m = Math.max(qt.length, tt.length);
            const s = 1 - levenshteinDistance(qt, tt) / m;
            if (s > best) best = s;
        }
        qSum += best;
    }

    let tSum = 0;
    for (const tt of tTokens) {
        let best = 0;
        for (const qt of qTokens) {
            if (qt === tt) {
                best = 1;
                break;
            }
            const m = Math.max(qt.length, tt.length);
            const s = 1 - levenshteinDistance(qt, tt) / m;
            if (s > best) best = s;
        }
        tSum += best;
    }

    const qAvg = qSum / qTokens.length;
    const tAvg = tSum / tTokens.length;
    return (qAvg + tAvg) / 2;
}

/**
 * Bygger en flat søkeliste av alle arter og underarter fra norske_arter.json
 * (ekskludert grupper med erGruppe: true).
 *
 * @param {Array<object>} speciesList
 * @param {'nb' | 'nn'} [lang='nn']
 * @returns {Array<object>}
 */
export function buildAllSpeciesTargets(speciesList, lang = 'nn') {
    if (!Array.isArray(speciesList)) return [];

    const targets = [];

    for (const sp of speciesList) {
        if (!sp || sp.erGruppe) continue;

        const nbName = sp.norwegian || sp.taxonName || sp.nameNob || '';
        const nnName = sp.nynorsk || sp.nameNno || nbName;
        const latinName = sp.latin || sp.scientificName || sp.latinName || '';
        const displayLabel = lang === 'nn' ? nnName : nbName;
        const variants = uniqueNonEmpty([nbName, nnName]);

        const aoMainEntry = {
            taxonName: nbName,
            nynorsk: sp.nynorsk || sp.nameNno || null,
            nameNob: nbName,
            nameNno: sp.nynorsk || sp.nameNno || null,
            scientificName: latinName,
            source: 'offline',
            isSub: Boolean(sp.isSub),
            id: sp.id ?? sp.taxonId ?? (latinName || nbName),
            ...(sp.taxonId !== undefined ? { taxonId: sp.taxonId } : {}),
            ...(typeof sp.antallFunn === 'number' ? { antallFunn: sp.antallFunn } : {}),
        };

        if (variants.length > 0) {
            targets.push({
                id: `sp:${latinName || nbName}`,
                label: displayLabel,
                norwegian: nbName,
                nynorsk: nnName,
                latin: latinName,
                antallFunn: typeof sp.antallFunn === 'number' ? sp.antallFunn : null,
                isSubspecies: Boolean(sp.isSub),
                raw: aoMainEntry,
                variants,
                normalizedVariants: variants.map((v) => ({
                    rawLower: v.toLowerCase(),
                    norm: normalizeNorwegianSpeech(v, { mode: 'species' }),
                })),
            });
        }

        if (Array.isArray(sp.subspecies)) {
            for (const sub of sp.subspecies) {
                if (!sub || !sub.latin) continue;

                // Ignorer «nan»-verdier som kan forekomme i rå artsdata fra eksport
                const subRawNb = cleanRawSpeciesName(sub.nameNob)
                    || cleanRawSpeciesName(sub.norwegian)
                    || cleanRawSpeciesName(sub.taxonName);
                const subRawNn = cleanRawSpeciesName(sub.nameNno)
                    || cleanRawSpeciesName(sub.nynorsk);
                const subNb = subRawNb
                    ? formatSubspeciesBokmal(subRawNb, nbName)
                    : `${nbName}, ${sub.latin}`;
                const subNn = subRawNn || (subRawNb
                    ? formatSubspeciesNynorsk(subRawNb, nbName, nnName)
                    : subNb);

                // Underartsnavn uten foreldrenavn eller latinsk siste ledd (f.eks. «cabaret»)
                const fullLatin = String(sub.latinName || sub.latin).trim();
                const latinParts = fullLatin.split(/\s+/);
                const subEpithet = latinParts.length >= 3 ? latinParts[2] : '';
                const combinedNb = subNb && nbName && !subNb.toLowerCase().includes(nbName.toLowerCase())
                    ? `${nbName} ${subNb}`
                    : subNb;
                const combinedNn = subNn && nnName && !subNn.toLowerCase().includes(nnName.toLowerCase())
                    ? `${nnName} ${subNn}`
                    : subNn;

                const subVariants = uniqueNonEmpty([
                    subRawNb,
                    subNb,
                    subNn,
                    combinedNb,
                    combinedNn,
                    subEpithet && nbName ? `${nbName} ${subEpithet}` : '',
                    subEpithet && nnName ? `${nnName} ${subEpithet}` : '',
                ]);

                if (subVariants.length === 0) continue;

                const subLabel = lang === 'nn'
                    ? (subNn || subNb || sub.latin)
                    : (subNb || sub.latin);

                const aoSubEntry = {
                    taxonName: subNb || sub.latin,
                    nynorsk: subNn || null,
                    nameNob: subNb || sub.latin,
                    nameNno: subNn || null,
                    scientificName: sub.latin,
                    source: 'offline',
                    isSub: true,
                    parentId: sub.parentId ?? sp.id ?? sp.taxonId ?? latinName ?? nbName,
                    ...(sub.id !== undefined || sub.taxonId !== undefined
                        ? { id: sub.id ?? sub.taxonId, taxonId: sub.taxonId ?? sub.id }
                        : {}),
                    ...(typeof sub.antallFunn === 'number' ? { antallFunn: sub.antallFunn } : {}),
                };

                targets.push({
                    id: `sub:${sub.latin}`,
                    label: subLabel,
                    norwegian: subNb || sub.latin,
                    nynorsk: subNn || subNb || sub.latin,
                    latin: fullLatin || sub.latin,
                    antallFunn: typeof sub.antallFunn === 'number' ? sub.antallFunn : null,
                    parentAntallFunn: typeof sp.antallFunn === 'number' ? sp.antallFunn : null,
                    isSubspecies: true,
                    parentNor: nbName,
                    parentNynorsk: nnName,
                    raw: aoSubEntry,
                    variants: subVariants,
                    normalizedVariants: subVariants.map((v) => ({
                        rawLower: v.toLowerCase(),
                        norm: normalizeNorwegianSpeech(v, { mode: 'species' }),
                    })),
                });
            }
        }
    }

    return targets;
}

/**
 * Beregner sannsynlighetsjustering (prior) basert på artens funnhyppighet i Norge (antallFunn).
 * - Svært vanlige arter (f.eks. kjøttmeis, svarttrost, kråke, kvinand) får tydelig positiv vekting.
 * - Mindre vanlige arter (f.eks. trane) får lavere positiv vekting enn svært vanlige (f.eks. kråke).
 * - Sjeldne arter (< ~5 000 funn, f.eks. kveldsfalk/aftenfalk, svartterne, kaneland) får negativ vekting.
 * - Vekten dempes kraftig ved eksakte treff (>= 0.99) slik at tydelig uttalte sjeldne arter fortsatt vinner.
 *
 * @param {number} antallFunn
 * @param {number} bestScore
 * @param {boolean} [isSubspecies=false]
 * @returns {number}
 */
export function computeSpeciesPriorAdjustment(antallFunn, bestScore, isSubspecies = false) {
    if (isSubspecies) return 0;

    const count = Math.max(0, Number(antallFunn) || 0);
    const logCount = Math.log10(count + 1);
    const NEUTRAL_LOG = 3.7; // ~5 000 funn i Norge som nøytralt nivå

    let signedPrior;
    if (logCount < NEUTRAL_LOG) {
        // Negativ vekting for sjeldne arter (f.eks. kaneland, kveldsfalk, svartterne)
        signedPrior = -((NEUTRAL_LOG - logCount) / NEUTRAL_LOG) * 0.14;
    } else {
        // Positiv vekting for vanlige arter, med tydelig løft for de vanligste (kjøttmeis, svarttrost, kråke, kvinand)
        const norm = Math.min(1, (logCount - NEUTRAL_LOG) / 2.2);
        signedPrior = norm * 0.045 + norm * norm * 0.065;
    }

    const uncertaintyWeight = bestScore >= 0.99
        ? 0.05
        : Math.min(1.5, Math.max(0.15, (1.02 - bestScore) * 2.6));

    return signedPrior * uncertaintyWeight;
}

/**
 * Matcher en tale-transkripsjon mot hele listen av arter og underarter (Modus A)
 * med myk sesongvekting basert på observasjonsmåned (1–12).
 *
 * @param {string} transcript
 * @param {Array<object>} speciesListOrTargets — rå norske_arter.json eller forhåndsbygde mål fra buildAllSpeciesTargets()
 * @param {{
 *   lang?: 'nb' | 'nn',
 *   maxCandidates?: number,
 *   minScore?: number,
 *   autoSelectThreshold?: number,
 *   includeSubtaxa?: boolean,
 *   month?: number | null | false,
 *   seasonalContext?: object,
 * }} [options]
 */
export function matchSpeciesTranscript(transcript, speciesListOrTargets, options = {}) {
    const lang = options.lang || 'nn';
    const maxCandidates = options.maxCandidates ?? MAX_CANDIDATES;
    const minScore = options.minScore ?? MIN_CANDIDATE_SCORE;
    const autoSelectThreshold = options.autoSelectThreshold ?? AUTO_SELECT_THRESHOLD;
    const alwaysPickBest = options.alwaysPickBest ?? true;
    const includeSubtaxa = options.includeSubtaxa ?? true;
    const month = options.month === null || options.month === false
        ? null
        : (Number(options.month) || (new Date().getMonth() + 1));
    const seasonalContext = options.seasonalContext || {};

    const rawTranscript = cleanTranscriptText(transcript);
    const rawLower = rawTranscript.toLowerCase();
    const queryNorm = normalizeNorwegianSpeech(rawTranscript, { mode: 'species' });

    if (!queryNorm.compact || !Array.isArray(speciesListOrTargets) || speciesListOrTargets.length === 0) {
        return {
            transcript: rawTranscript,
            normalizedTranscript: queryNorm.normalized,
            topMatch: null,
            candidates: [],
            autoSelect: false,
            requiresConfirmation: false,
            confidence: 0,
            month,
        };
    }

    const targets = speciesListOrTargets[0]?.normalizedVariants
        ? speciesListOrTargets
        : buildAllSpeciesTargets(speciesListOrTargets, lang);

    const scoredAboveMin = [];
    const allScored = [];

    for (const target of targets) {
        if (!includeSubtaxa && (target.isSubspecies || target.raw?.isSub)) {
            continue;
        }
        let textScore = 0;
        let matchedVariant = target.label;

        for (let i = 0; i < target.normalizedVariants.length; i++) {
            const nv = target.normalizedVariants[i];
            const s = fuzzyScore(queryNorm, nv.norm, rawLower, nv.rawLower);
            if (s > textScore) {
                textScore = s;
                matchedVariant = target.variants[i];
            }
        }

        const seasonEval = month
            ? evaluateSpeciesSeasonality(target, month, seasonalContext)
            : { multiplier: 1.0, status: 'in_season', category: 'year_round', locallyConfirmed: false };

        const seasonalScore = month
            ? Math.min(1.0, textScore * seasonEval.multiplier)
            : textScore;

        const hasKnownFunn = typeof target.antallFunn === 'number';
        const rawPrior = hasKnownFunn
            ? computeSpeciesPriorAdjustment(target.antallFunn, textScore, target.isSubspecies)
            : 0;
        // Når 0.85-multiplikatoren allerede er brukt på nasjonale sjeldenheter, unngå dobbel nedvekting
        const priorAdjustment = seasonEval.status === 'rare' ? rawPrior * 0.25 : rawPrior;
        const rankScore = seasonalScore + priorAdjustment;

        const entry = {
            item: target.raw,
            target,
            label: target.label,
            latin: target.latin,
            isSubspecies: target.isSubspecies,
            textScore,
            score: seasonalScore,
            seasonMultiplier: seasonEval.multiplier,
            seasonStatus: seasonEval.status,
            seasonCategory: seasonEval.category,
            locallyConfirmed: seasonEval.locallyConfirmed,
            rankScore,
            confidence: Math.round(seasonalScore * 100),
            matchedVariant,
        };

        if (textScore >= minScore || seasonalScore >= minScore) {
            scoredAboveMin.push(entry);
        }
        if (alwaysPickBest) {
            allScored.push(entry);
        }
    }

    // Velg alltid de beste treffene fra artslisten – også når ingen når over minScore
    const pool = scoredAboveMin.length > 0 ? scoredAboveMin : allScored;

    pool.sort((a, b) => {
        if (Math.abs(b.rankScore - a.rankScore) > 0.008) {
            return b.rankScore - a.rankScore;
        }
        // Ved tilnærmet uavgjort: eksakt/klart bedre teksttreff slår mindre presise treff (f.eks. storfugl over orrfugl)
        if (Math.abs(b.textScore - a.textScore) >= 0.03) {
            return b.textScore - a.textScore;
        }
        // Deretter slår hovedart underart, og mer vanlige arter slår sjeldne
        if (a.isSubspecies !== b.isSubspecies) {
            return a.isSubspecies ? 1 : -1;
        }
        return (b.target.antallFunn || 0) - (a.target.antallFunn || 0);
    });

    const uniqueOrdered = [];
    const seenLabels = new Set();
    for (const entry of pool) {
        const key = entry.label.toLowerCase();
        if (seenLabels.has(key)) continue;
        seenLabels.add(key);
        uniqueOrdered.push(entry);
    }

    const selectedEntries = uniqueOrdered.slice(0, maxCandidates);

    // Garanter at nær-eksakte fonetiske treff (textScore >= 0.92) utenfor sesong eller sjeldne
    // alltid løftes inn blant de 3 øverste hurtigvalgskandidatene
    const topThreeKeys = new Set(selectedEntries.slice(0, 3).map((e) => e.label.toLowerCase()));
    const nearExactOutsideTop3 = uniqueOrdered.find(
        (e) => e.textScore >= 0.92 && !topThreeKeys.has(e.label.toLowerCase())
    );
    if (nearExactOutsideTop3) {
        const existingIdx = selectedEntries.findIndex(
            (e) => e.label.toLowerCase() === nearExactOutsideTop3.label.toLowerCase()
        );
        if (existingIdx >= 0) {
            selectedEntries.splice(existingIdx, 1);
        }
        const insertAt = Math.min(2, selectedEntries.length);
        selectedEntries.splice(insertAt, 0, nearExactOutsideTop3);
        if (selectedEntries.length > maxCandidates) {
            selectedEntries.length = maxCandidates;
        }
    }

    const candidates = selectedEntries.map(({ target, rankScore, ...rest }) => rest);
    const topMatch = candidates[0] || null;
    const runnerUp = candidates[1] || null;

    // Hindre auto-valg for arter utenfor sesong eller nasjonale sjeldenheter (med mindre lokalt bekreftet),
    // slik at brukeren bekrefter uvanlige funn med ett trykk
    const requiresConfirmation = Boolean(
        topMatch &&
        !topMatch.locallyConfirmed &&
        (topMatch.seasonStatus === 'out_of_season' || topMatch.seasonStatus === 'rare')
    );

    // Auto-velg når konfidensen er over 80 %, funnet er i sesong/skuldermåned, og toppkandidaten skiller seg klart fra nr. 2
    const clearMargin = !runnerUp || (topMatch.score - runnerUp.score) >= 0.04 || topMatch.score >= 0.94;
    const autoSelect = Boolean(
        topMatch &&
        !requiresConfirmation &&
        topMatch.score > autoSelectThreshold &&
        clearMargin
    );

    return {
        transcript: rawTranscript,
        normalizedTranscript: queryNorm.normalized,
        topMatch,
        candidates,
        autoSelect,
        requiresConfirmation,
        confidence: topMatch ? topMatch.confidence : 0,
        month,
    };
}

/**
 * Matcher en tale-transkripsjon mot aktive/nære/nedlastede lokaliteter (Modus B).
 *
 * @param {string} transcript
 * @param {Array<string | { id?: string|number, name?: string, municipality?: string, county?: string, distanceKm?: number }>} localities
 * @param {{ maxCandidates?: number, minScore?: number, autoSelectThreshold?: number }} [options]
 */
export function matchLocalityTranscript(transcript, localities, options = {}) {
    const maxCandidates = options.maxCandidates ?? MAX_CANDIDATES;
    const minScore = options.minScore ?? MIN_CANDIDATE_SCORE;
    const autoSelectThreshold = options.autoSelectThreshold ?? AUTO_SELECT_THRESHOLD;

    const rawTranscript = cleanTranscriptText(transcript);
    const rawLower = rawTranscript.toLowerCase();
    const queryNorm = normalizeNorwegianSpeech(rawTranscript, { mode: 'locality' });

    if (!queryNorm.compact || !Array.isArray(localities) || localities.length === 0) {
        return {
            transcript: rawTranscript,
            normalizedTranscript: queryNorm.normalized,
            topMatch: null,
            candidates: [],
            autoSelect: false,
            confidence: 0,
        };
    }

    const scored = [];
    const seenKeys = new Set();

    for (const loc of localities) {
        const item = typeof loc === 'string' ? { name: loc } : loc;
        const name = String(item?.name || item?.lokalitet || '').trim();
        if (!name) continue;

        const dedupeKey = item.id != null ? `id:${item.id}` : `name:${name.toLowerCase()}`;
        if (seenKeys.has(dedupeKey)) continue;
        seenKeys.add(dedupeKey);

        const variants = uniqueNonEmpty([
            name,
            item.municipality ? `${name} ${item.municipality}` : '',
        ]);

        let bestScore = 0;
        let matchedVariant = name;
        for (const variant of variants) {
            const norm = normalizeNorwegianSpeech(variant, { mode: 'locality' });
            const s = fuzzyScore(queryNorm, norm, rawLower, variant.toLowerCase());
            if (s > bestScore) {
                bestScore = s;
                matchedVariant = variant;
            }
        }

        if (bestScore >= minScore) {
            const dist = typeof item.distanceKm === 'number' && Number.isFinite(item.distanceKm)
                ? item.distanceKm
                : Infinity;
            scored.push({
                item,
                label: name,
                subtitle: item.municipality || item.county || '',
                distanceKm: dist,
                score: bestScore,
                confidence: Math.round(bestScore * 100),
                matchedVariant,
            });
        }
    }

    scored.sort((a, b) => {
        if (Math.abs(b.score - a.score) > 0.015) {
            return b.score - a.score;
        }
        // Ved nesten lik score vinner nærmeste lokalitet
        if (a.distanceKm !== b.distanceKm) {
            return a.distanceKm - b.distanceKm;
        }
        return b.score - a.score;
    });

    const candidates = scored.slice(0, maxCandidates);
    const topMatch = candidates[0] || null;
    const runnerUp = candidates[1] || null;

    const clearMargin = !runnerUp || (topMatch.score - runnerUp.score) >= 0.04 || topMatch.score >= 0.94;
    const autoSelect = Boolean(topMatch && topMatch.score > autoSelectThreshold && clearMargin);

    return {
        transcript: rawTranscript,
        normalizedTranscript: queryNorm.normalized,
        topMatch,
        candidates,
        autoSelect,
        confidence: topMatch ? topMatch.confidence : 0,
    };
}

function cleanRawSpeciesName(val) {
    const s = String(val || '').trim();
    if (!s || s.toLowerCase() === 'nan') return '';
    return s;
}

/**
 * @param {Array<string | undefined | null>} list
 * @returns {string[]}
 */
function uniqueNonEmpty(list) {
    const seen = new Set();
    const out = [];
    for (const v of list) {
        const s = String(v || '').trim();
        if (!s) continue;
        const key = s.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(s);
    }
    return out;
}
