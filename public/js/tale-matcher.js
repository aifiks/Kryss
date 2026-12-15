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
 * @param {{ mode?: 'species' | 'locality', speciesGroup?: string }} [options]
 * @returns {{ normalized: string, compact: string, tokens: string[] }}
 */
export function normalizeNorwegianSpeech(rawText, options = {}) {
    const mode = options.mode || 'species';
    const speciesGroup = options.speciesGroup != null && String(options.speciesGroup).trim() !== ''
        ? String(options.speciesGroup).trim()
        : '8';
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
        if (speciesGroup === '8') {
            // Norske og vestlandske dialekt- og nynorsk/bokmål-varianter som berre gjeld fuglenamn
            // Kjøres før generelle diftong-/ortografireduksjoner (skj->sj, au->ø, æ->e) slik at reglene alltid treffer
            text = text
                // Hele dialekt- og feltnavn for vanlige fugleartar (utvetydige)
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
                // Fuglespesifikke stammer (nynorsk, bokmål og dialekt)
                .replace(/mås(?=[aeio]|(?![a-zæøå]))/g, 'måk')
                .replace(/vassong/g, 'vannsang')
                .replace(/song/g, 'sang')
                .replace(/sporv/g, 'spurv')
                .replace(/vengje|vinge|veng/g, 'ving')
                .replace(/trast/g, 'trost')
                .replace(/gauk/g, 'gjøk')
                .replace(/stare/g, 'stær')
                .replace(/dukk/g, 'dykk')
                .replace(/segl/g, 'seil')
                .replace(/symje/g, 'svømme')
                .replace(/ramn/g, 'ravn')
                .replace(/skrikje/g, 'skrike')
                .replace(/(?:kyrkje|kjerk)/g, 'kirke')
                .replace(/tjuv/g, 'tyv')
                .replace(/skei/g, 'skje')
                .replace(/rjup[ae]/g, 'rype')
                .replace(/spu[ae]/g, 'spove')
                .replace(/duv[ae]/g, 'due')
                .replace(/ødn(?=[aeio]?n?(?![a-zæøå]))/g, 'ørn')
                .replace(/sval(?:er|u)/g, 'svale');
        } else if (speciesGroup === '9') {
            // Vanlege feltnamn og nynorsk-/bokmålsvariantar for amfibium og reptil
            text = text
                .replace(/(?<![a-zæøå])(?:liten|lita|vesle|små)\s+salamander(?:en|ar|er)?(?![a-zæøå])/g, 'småsalamander')
                .replace(/(?<![a-zæøå])stor\s+salamander(?:en|ar|er)?(?![a-zæøå])/g, 'storsalamander')
                .replace(/(?<![a-zæøå])(?:vanlig|vanleg)\s+frosk(?:en|ar|er)?(?![a-zæøå])/g, 'buttsnutefrosk')
                .replace(/(?<![a-zæøå])(?:vanlig|vanleg)\s+padde(?:n|a|r)?(?![a-zæøå])/g, 'nordpadde')
                .replace(/(?<![a-zæøå])(?:vanlig|vanleg)\s+firfisle(?:n|a|r)?(?![a-zæøå])/g, 'nordfirfisle')
                .replace(/skjelpadde/g, 'skilpadde')
                .replace(/lêr/g, 'lær');
        }

        // Generelle artsstammer på tvers av artsgrupper (nynorsk, bokmål og dialekt)
        text = text
            .replace(/(?:hove|høve|haud)/g, 'hode')
            .replace(/vass/g, 'vann')
            .replace(/vatn/g, 'vann')
            .replace(/fluge/g, 'flue')
            .replace(/kross/g, 'kors')
            .replace(/(?<![a-zæøå])band(?=[a-zæøå])/g, 'bånd')
            .replace(/halsband/g, 'halsbånd')
            .replace(/tjukk/g, 'tykk')
            .replace(/(?:auge|auga|øie)/g, 'øye')
            .replace(/øyre/g, 'øre')
            .replace(/fesk/g, 'fisk')
            .replace(/brøst/g, 'bryst')
            .replace(/jarn/g, 'jern')
            .replace(/bjerke/g, 'bjørke')
            .replace(/skau/g, 'skog')
            .replace(/rau(?!d)(?=[bcdfghjklmnpqrstvwxz])/g, 'raud');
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
    const charMask = computePhoneticCharMask(compact);

    return { normalized, compact, tokens, charMask };
}

/**
 * Rask 32-bits fonetisk teiknklasse-bitmaske for O(1) grovfiltrering før
 * Levenshtein/fonetisk redigeringsavstand. Grupperer dei same konsonant-
 * og vokalpara som phoneticEditDistance() (b/p, d/t, g/k, f/v, s/z/c, e/æ, o/å).
 *
 * @param {string} compact
 * @returns {number}
 */
function computePhoneticCharMask(compact) {
    let mask = 0;
    for (let i = 0; i < compact.length; i++) {
        const c = compact.charCodeAt(i);
        let bit = 28;
        if (c === 98 || c === 112) bit = 1;       // b, p
        else if (c === 100 || c === 116) bit = 3; // d, t
        else if (c === 103 || c === 107) bit = 6; // g, k
        else if (c === 102 || c === 118) bit = 5; // f, v
        else if (c === 115 || c === 122 || c === 99) bit = 18; // s, z, c
        else if (c === 101 || c === 230) bit = 4; // e, æ
        else if (c === 111 || c === 229) bit = 14; // o, å
        else if (c === 248) bit = 26;             // ø
        else if (c >= 97 && c <= 122) bit = c - 97;
        else if (c >= 48 && c <= 57) bit = 27;
        mask |= (1 << bit);
    }
    return mask;
}

function popcount32(x) {
    x = x - ((x >>> 1) & 0x55555555);
    x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
    return (((x + (x >>> 4)) & 0x0F0F0F0F) * 0x01010101) >>> 24;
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
let _levPrev = new Int32Array(256);
let _levCurr = new Int32Array(256);
let _phonPrev = new Float64Array(256);
let _phonCurr = new Float64Array(256);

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
    if (_levPrev.length <= bLen) {
        _levPrev = new Int32Array(bLen + 64);
        _levCurr = new Int32Array(bLen + 64);
    }
    let prev = _levPrev;
    let curr = _levCurr;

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

const VOWEL_CODES = new Set([97, 101, 105, 111, 117, 121, 230, 248, 229]); // a, e, i, o, u, y, æ, ø, å
const PHONETIC_PAIR_CODE_COSTS = new Map([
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
].map(([pair, cost]) => [(pair.charCodeAt(0) << 16) | pair.charCodeAt(2), cost]));

function phoneticSubCostCode(ca, cb) {
    if (ca === cb) return 0;
    const pair = PHONETIC_PAIR_CODE_COSTS.get((ca << 16) | cb);
    if (pair !== undefined) return pair;
    if (VOWEL_CODES.has(ca) && VOWEL_CODES.has(cb)) return 0.55;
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
    if (_phonPrev.length <= bLen) {
        _phonPrev = new Float64Array(bLen + 64);
        _phonCurr = new Float64Array(bLen + 64);
    }
    let prev = _phonPrev;
    let curr = _phonCurr;

    prev[0] = 0;
    for (let j = 1; j <= bLen; j++) {
        prev[j] = prev[j - 1] + (b.charCodeAt(j - 1) === 104 ? 0.5 : 1.0); // 'h' = 104
    }

    for (let i = 1; i <= a.length; i++) {
        const ca = a.charCodeAt(i - 1);
        const delCost = ca === 104 ? 0.5 : 1.0;
        curr[0] = prev[0] + delCost;
        for (let j = 1; j <= bLen; j++) {
            const cb = b.charCodeAt(j - 1);
            const insCost = cb === 104 ? 0.5 : 1.0;
            const sub = prev[j - 1] + phoneticSubCostCode(ca, cb);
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

    // Rask grovfiltrering når ingen delstreng/prefiks kan slå inn:
    // hopp over tung O(n*m) DP når lengdeforholdet eller teiknoverlappen gjer >= 0.42 umogleg.
    const qLen = queryNorm.compact.length;
    const tLen = targetNorm.compact.length;
    const minLen = qLen < tLen ? qLen : tLen;
    const maxLen = qLen > tLen ? qLen : tLen;
    const canPhrase = qLen > tLen && tLen >= 4 && queryNorm.normalized.includes(targetNorm.normalized);
    const canPrefix = qLen >= 4 && targetNorm.compact.startsWith(queryNorm.compact);
    if (!canPhrase && !canPrefix) {
        if (queryNorm.tokens.length === 1 && targetNorm.tokens.length === 1 && minLen / maxLen < 0.25) {
            return 0;
        }
        if (minLen >= 4 && queryNorm.charMask && targetNorm.charMask) {
            const shared = popcount32(queryNorm.charMask & targetNorm.charMask);
            if (shared <= 1) {
                return 0;
            }
            const qBits = popcount32(queryNorm.charMask);
            if (qBits >= 5 && shared / qBits < 0.30) {
                return 0;
            }
        }
    }

    // 1. Compact Levenshtein + norsk fonetisk redigeringsavstand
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
 * Bygger en flat søkeliste av alle arter og underarter fra lokal artsliste
 * (ekskludert grupper med erGruppe: true). Når `options.speciesGroupId` er sett,
 * vert artar som uttrykkeleg høyrer til ei anna artsgruppe filtrerte bort.
 *
 * @param {Array<object>} speciesList
 * @param {'nb' | 'nn'} [lang='nn']
 * @param {{ speciesGroupId?: string, speciesGroup?: string }} [options]
 * @returns {Array<object>}
 */
export function buildAllSpeciesTargets(speciesList, lang = 'nn', options = {}) {
    if (!Array.isArray(speciesList)) return [];

    const rawFilterGroup = options?.speciesGroupId ?? options?.speciesGroup ?? '';
    const filterGroupId = String(rawFilterGroup || '').trim();
    const normSpeciesGroup = filterGroupId || '8';
    const targets = [];

    for (const sp of speciesList) {
        if (!sp || sp.erGruppe) continue;

        const rawSpGroup = sp.speciesGroupId != null ? String(sp.speciesGroupId).trim() : '';
        if (filterGroupId && rawSpGroup && rawSpGroup !== filterGroupId) {
            continue;
        }
        const resolvedGroupId = rawSpGroup || filterGroupId || undefined;

        const nbName = sp.norwegian || sp.taxonName || sp.nameNob || '';
        const nnName = sp.nynorsk || sp.nameNno || nbName;
        const rawSciHtml = typeof sp.scientificNameHtml === 'string'
            ? sp.scientificNameHtml.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()
            : '';
        const latinName = sp.latin || sp.scientificName || sp.latinName || rawSciHtml || '';
        const displayLabel = lang === 'nn' ? nnName : nbName;
        const variants = uniqueNonEmpty([nbName, nnName]);

        const aoMainEntry = {
            taxonName: nbName,
            nynorsk: sp.nynorsk || sp.nameNno || null,
            nameNob: nbName,
            nameNno: sp.nynorsk || sp.nameNno || null,
            scientificName: latinName,
            source: sp.source || 'offline',
            isSub: Boolean(sp.isSub),
            id: sp.id ?? sp.taxonId ?? (latinName || nbName),
            ...(sp.taxonId !== undefined ? { taxonId: sp.taxonId } : {}),
            ...(resolvedGroupId !== undefined ? { speciesGroupId: resolvedGroupId } : {}),
            ...(sp.protectionLevelId !== undefined ? { protectionLevelId: sp.protectionLevelId } : {}),
            ...(sp.scientificNameHtml !== undefined ? { scientificNameHtml: sp.scientificNameHtml } : {}),
            ...(sp.leaf !== undefined ? { leaf: sp.leaf } : {}),
            ...(typeof sp.antallFunn === 'number' ? { antallFunn: sp.antallFunn } : {}),
        };

        if (variants.length > 0) {
            targets.push({
                id: `sp:${latinName || nbName}`,
                label: displayLabel,
                norwegian: nbName,
                nynorsk: nnName,
                latin: latinName,
                ...(resolvedGroupId !== undefined ? { speciesGroupId: resolvedGroupId } : {}),
                antallFunn: typeof sp.antallFunn === 'number' ? sp.antallFunn : null,
                isSubspecies: Boolean(sp.isSub),
                raw: aoMainEntry,
                variants,
                normalizedVariants: variants.map((v) => ({
                    rawLower: v.toLowerCase(),
                    norm: normalizeNorwegianSpeech(v, { mode: 'species', speciesGroup: normSpeciesGroup }),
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
                    ...(resolvedGroupId !== undefined ? { speciesGroupId: resolvedGroupId } : {}),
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
                    ...(resolvedGroupId !== undefined ? { speciesGroupId: resolvedGroupId } : {}),
                    antallFunn: typeof sub.antallFunn === 'number' ? sub.antallFunn : null,
                    parentAntallFunn: typeof sp.antallFunn === 'number' ? sp.antallFunn : null,
                    isSubspecies: true,
                    parentNor: nbName,
                    parentNynorsk: nnName,
                    raw: aoSubEntry,
                    variants: subVariants,
                    normalizedVariants: subVariants.map((v) => ({
                        rawLower: v.toLowerCase(),
                        norm: normalizeNorwegianSpeech(v, { mode: 'species', speciesGroup: normSpeciesGroup }),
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
 *   speciesGroup?: string,
 * }} [options]
 */
export function matchSpeciesTranscript(transcript, speciesListOrTargets, options = {}) {
    const lang = options.lang || 'nn';
    const maxCandidates = options.maxCandidates ?? MAX_CANDIDATES;
    const minScore = options.minScore ?? MIN_CANDIDATE_SCORE;
    const autoSelectThreshold = options.autoSelectThreshold ?? AUTO_SELECT_THRESHOLD;
    const alwaysPickBest = options.alwaysPickBest ?? true;
    const includeSubtaxa = options.includeSubtaxa ?? true;
    const requestedGroup = options.speciesGroup != null && String(options.speciesGroup).trim() !== ''
        ? String(options.speciesGroup).trim()
        : '';
    const normSpeciesGroup = requestedGroup || '8';
    const month = options.month === null || options.month === false
        ? null
        : (Number(options.month) || (new Date().getMonth() + 1));
    const seasonalContext = options.seasonalContext || {};

    const rawTranscript = cleanTranscriptText(transcript);
    const rawLower = rawTranscript.toLowerCase();
    const queryNorm = normalizeNorwegianSpeech(rawTranscript, { mode: 'species', speciesGroup: normSpeciesGroup });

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
        : buildAllSpeciesTargets(
            speciesListOrTargets,
            lang,
            requestedGroup ? { speciesGroupId: requestedGroup } : {}
        );

    const scoredAboveMin = [];
    const allScored = [];

    for (const target of targets) {
        if (!includeSubtaxa && (target.isSubspecies || target.raw?.isSub)) {
            continue;
        }
        if (requestedGroup) {
            const targetGroup = target.speciesGroupId ?? target.raw?.speciesGroupId;
            if (targetGroup != null && String(targetGroup).trim() !== '' && String(targetGroup).trim() !== requestedGroup) {
                continue;
            }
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

        if (textScore === 0 && !alwaysPickBest) {
            continue;
        }
        // Når me har eit svakt treff (< minScore), hopp over tung sesong- og objektallokering
        // så lenge me allereie har minst éin kandidat over minScore.
        if (textScore < minScore && scoredAboveMin.length > 0) {
            continue;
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
        } else if (alwaysPickBest) {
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

const localityNormCache = new Map();

function getCachedLocalityNorm(variant) {
    let cached = localityNormCache.get(variant);
    if (!cached) {
        cached = {
            rawLower: variant.toLowerCase(),
            norm: normalizeNorwegianSpeech(variant, { mode: 'locality' }),
        };
        if (localityNormCache.size > 5000) {
            localityNormCache.clear();
        }
        localityNormCache.set(variant, cached);
    }
    return cached;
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
            const cached = getCachedLocalityNorm(variant);
            const s = fuzzyScore(queryNorm, cached.norm, rawLower, cached.rawLower);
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

const NUMBER_UNITS = new Map([
    ['en', 1], ['ei', 1], ['et', 1], ['ett', 1], ['ein', 1], ['eitt', 1],
    ['to', 2], ['två', 2], ['tvo', 2],
    ['tre', 3], ['tri', 3],
    ['fire', 4], ['fira', 4],
    ['fem', 5],
    ['seks', 6],
    ['sju', 7], ['syv', 7],
    ['åtte', 8], ['otte', 8],
    ['ni', 9],
    ['ti', 10],
    ['elleve', 11], ['elve', 11],
    ['tolv', 12], ['tølv', 12],
    ['tretten', 13], ['fjorten', 14], ['femten', 15],
    ['seksten', 16], ['sytten', 17], ['søtten', 17],
    ['atten', 18], ['nitten', 19],
]);

const NUMBER_TENS = new Map([
    ['tjue', 20], ['tyve', 20],
    ['tretti', 30], ['tredve', 30],
    ['førti', 40],
    ['femti', 50],
    ['seksti', 60],
    ['sytti', 70], ['søtti', 70],
    ['åtti', 80], ['øtti', 80],
    ['nitti', 90],
]);

const SINGLE_DIGIT_WORDS = new Map([
    ['1', 1], ['en', 1], ['ein', 1], ['ei', 1], ['et', 1], ['ett', 1],
    ['2', 2], ['to', 2], ['två', 2], ['tvo', 2],
    ['3', 3], ['tre', 3], ['tri', 3],
    ['4', 4], ['fire', 4], ['fira', 4],
    ['5', 5], ['fem', 5],
    ['6', 6], ['seks', 6],
    ['7', 7], ['sju', 7], ['syv', 7],
]);

const VALID_K_AGES = new Set([
    '1K', '1K+',
    '2K', '2K-', '2K+',
    '3K', '3K-', '3K+',
    '4K', '4K-', '4K+',
    '5K', '5K-', '5K+',
    '6K', '6K-', '6K+',
    '7K', '7K-', '7K+',
]);

const ACTIVITY_VOICE_PATTERNS = [
    {
        re: /(?<![a-zæøå0-9])(?:trekk(?:er|ar|ende|ande)?|trakk)(?:\s+(?:mot|i\s+retning))?(?:\s+(nordøst|nordaust|sørøst|søraust|sørvest|nordvest|nord|øst|aust|sør|vest|nø|sø|sv|nv|n|ø|s|v))?(?![a-zæøå0-9])/i,
        resolve: (m) => {
            const dirMap = {
                nord: 'N', n: 'N',
                nordøst: 'NØ', nordaust: 'NØ', nø: 'NØ',
                øst: 'Ø', aust: 'Ø', ø: 'Ø',
                sørøst: 'SØ', søraust: 'SØ', sø: 'SØ',
                sør: 'S', s: 'S',
                sørvest: 'SV', sv: 'SV',
                vest: 'V', v: 'V',
                nordvest: 'NV', nv: 'NV',
            };
            const dir = m[1] ? dirMap[m[1].toLowerCase()] : '';
            return dir ? `Trekkende mot ${dir}` : 'Trekkende';
        },
    },
    {
        re: /(?<![a-zæøå0-9])(?:syng(?:er|ende|ande|jande)?|sang|spill(?:er|ende|ande)?)(?![a-zæøå0-9])/i,
        value: 'Sang/spill, ikke hekking',
    },
    {
        re: /(?<![a-zæøå0-9])(?:overflyg(?:ende|ande)|overflyv(?:ende|ning)|flyg(?:ende|ande)|flygende|flyr|fløy|flaug)(?![a-zæøå0-9])/i,
        value: 'Overflygende',
    },
    {
        re: /(?<![a-zæøå0-9])(?:næringssøk(?:ende|ande|jande)?|beit(?:ende|ande|er|ar)|matleit(?:ande|ende)|eter|spiser)(?![a-zæøå0-9])/i,
        value: 'Næringssøkende',
    },
    {
        re: /(?<![a-zæøå0-9])(?:rast(?:ende|ande|er|ar))(?![a-zæøå0-9])/i,
        value: 'Rastende',
    },
    {
        re: /(?<![a-zæøå0-9])(?:stasjonær(?:e|t)?)(?![a-zæøå0-9])/i,
        value: 'Stasjonær',
    },
    {
        re: /(?<![a-zæøå0-9])(?:(?:ved|på)\s+)?f[oôø]ring(?:s?plass|a)?(?![a-zæøå0-9])/i,
        value: 'Ved fôring',
    },
    {
        re: /(?<![a-zæøå0-9])(?:lokkelyd|lokk(?:er|ar|ende|ande)|rop(?:er|ar|ende|ande))(?![a-zæøå0-9])/i,
        value: 'Lokkelyd, øvrige lyder',
    },
    {
        re: /(?<![a-zæøå0-9])permanent\s+revir(?![a-zæøå0-9])/i,
        value: 'Permanent revir',
    },
    {
        re: /(?<![a-zæøå0-9])revir(?:\s+ikke\s+hekking)?(?![a-zæøå0-9])/i,
        value: 'Revir, ikke hekking',
    },
    {
        re: /(?<![a-zæøå0-9])(?:rug(?:ende|ande|er|ar))(?![a-zæøå0-9])/i,
        value: 'Rugende',
    },
    {
        re: /(?<![a-zæøå0-9])(?:reirbygg(?:ing|ande|jande))(?![a-zæøå0-9])/i,
        value: 'Reirbygging',
    },
    {
        re: /(?<![a-zæøå0-9])mat\s+til\s+ung(?:er|ar)(?![a-zæøå0-9])/i,
        value: 'Mat til unger',
    },
    {
        re: /(?<![a-zæøå0-9])(?:ringmerk(?:et|a))(?![a-zæøå0-9])/i,
        value: 'Ringmerket',
    },
    {
        re: /(?<![a-zæøå0-9])trafikkdrept(?![a-zæøå0-9])/i,
        value: 'Trafikkdrept',
    },
    {
        re: /(?<![a-zæøå0-9])(?:syk|sjuk)(?![a-zæøå0-9])/i,
        value: 'Syk',
    },
    {
        re: /(?<![a-zæøå0-9])død(?![a-zæøå0-9])/i,
        value: 'Død - ukjent dødsårsak',
    },
];

function parseCompoundNorwegianNumber(phraseTokens) {
    if (!phraseTokens.length) return null;
    if (phraseTokens.length === 1 && /^\d+$/.test(phraseTokens[0])) {
        const n = parseInt(phraseTokens[0], 10);
        return n > 0 && n < 1000000 ? n : null;
    }

    let total = 0;
    let current = 0;
    let matched = false;

    for (const rawTok of phraseTokens) {
        const tok = rawTok.toLowerCase();
        if (tok === 'og') continue;

        if (NUMBER_UNITS.has(tok)) {
            current += NUMBER_UNITS.get(tok);
            matched = true;
            continue;
        }
        if (NUMBER_TENS.has(tok)) {
            current += NUMBER_TENS.get(tok);
            matched = true;
            continue;
        }
        if (tok === 'hundre' || tok === 'hundrede') {
            current = (current || 1) * 100;
            matched = true;
            continue;
        }
        if (tok === 'tusen') {
            total += (current || 1) * 1000;
            current = 0;
            matched = true;
            continue;
        }

        // Sammensatte tallord i ett ord, f.eks. «tjuefem» eller «femogtjue»
        let parsedCompound = null;
        for (const [tensWord, tensVal] of NUMBER_TENS.entries()) {
            if (tok.startsWith(tensWord) && tok.length > tensWord.length) {
                const rest = tok.slice(tensWord.length);
                if (NUMBER_UNITS.has(rest) && NUMBER_UNITS.get(rest) <= 9) {
                    parsedCompound = tensVal + NUMBER_UNITS.get(rest);
                    break;
                }
            }
            if (tok.endsWith(tensWord) && tok.includes('og')) {
                const parts = tok.split('og');
                if (parts.length === 2 && NUMBER_UNITS.has(parts[0]) && parts[1] === tensWord) {
                    parsedCompound = tensVal + NUMBER_UNITS.get(parts[0]);
                    break;
                }
            }
        }
        if (parsedCompound !== null) {
            current += parsedCompound;
            matched = true;
            continue;
        }

        return null;
    }

    const result = total + current;
    return matched && result > 0 && result < 1000000 ? result : null;
}

function extractCountFromText(text) {
    const rawTokens = text.split(/\s+/).filter(Boolean);
    if (!rawTokens.length) return { count: null, remainingText: text };

    const isNumberToken = (tok, nextTok = '') => {
        const t = tok.toLowerCase();
        if (/^\d+$/.test(t)) return true;
        if (NUMBER_UNITS.has(t) || NUMBER_TENS.has(t)) return true;
        if (t === 'hundre' || t === 'tusen') return true;
        if (t === 'og' && nextTok && (NUMBER_UNITS.has(nextTok.toLowerCase()) || NUMBER_TENS.has(nextTok.toLowerCase()))) {
            return true;
        }
        return parseCompoundNorwegianNumber([t]) !== null;
    };

    for (let i = 0; i < rawTokens.length; i += 1) {
        if (!isNumberToken(rawTokens[i], rawTokens[i + 1])) continue;
        // «og» må ikke starte en tallsekvens
        if (rawTokens[i].toLowerCase() === 'og') continue;

        let end = i + 1;
        while (end < rawTokens.length && isNumberToken(rawTokens[end], rawTokens[end + 1])) {
            end += 1;
        }
        // Ikke avslutt på løs «og»
        while (end > i + 1 && rawTokens[end - 1].toLowerCase() === 'og') {
            end -= 1;
        }

        const slice = rawTokens.slice(i, end);
        const parsed = parseCompoundNorwegianNumber(slice);
        if (parsed !== null) {
            const before = rawTokens.slice(0, i);
            const after = rawTokens.slice(end);
            // Fjern «stk»/«stykk» rett etter tallet
            if (after.length > 0 && /^(?:stk\.?|stykk(?:er|je)?)$/i.test(after[0])) {
                after.shift();
            }
            return {
                count: parsed,
                remainingText: [...before, ...after].join(' ').trim(),
            };
        }
    }

    return { count: null, remainingText: text };
}

/**
 * Parser en norsk/vestlandsk talekommando lokalt og deterministisk (offline),
 * slik at brukeren kan si:
 *   - «to gråmåsa 2k+» -> { action: 'register', count: 2, age: '2K+', speciesQuery: 'gråmåsa' }
 *   - «legg te fira gråmåsa» -> { action: 'add', count: 4, speciesQuery: 'gråmåsa' }
 *   - «fjern tre kråke» -> { action: 'remove', count: 3, speciesQuery: 'kråke' }
 *   - «legg til at antal pilfink er estimert» -> { action: 'set_estimated', estimated: true, speciesQuery: 'pilfink' }
 *
 * @param {string} transcript
 * @param {{ activities?: Array<string|{value?:string, label?:string, canonical?:string}> }} [options]
 * @returns {{
 *   raw: string,
 *   action: 'register' | 'add' | 'remove' | 'set_estimated',
 *   isDeleteVerb: boolean,
 *   count: number | null,
 *   unknownCount: boolean,
 *   estimated: boolean,
 *   age: string | null,
 *   gender: string | null,
 *   activity: string | null,
 *   speciesQuery: string,
 *   hasCommandModifiers: boolean,
 * }}
 */
export function parseVoiceCommand(transcript, options = {}) {
    const raw = cleanTranscriptText(transcript);
    let working = raw
        .toLowerCase()
        .replace(/[,!?;:"'«»()[\]{}…]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    const emptyResult = {
        raw,
        action: 'register',
        isDeleteVerb: false,
        count: null,
        unknownCount: false,
        estimated: false,
        age: null,
        gender: null,
        activity: null,
        speciesQuery: raw,
        hasCommandModifiers: false,
    };

    if (!working) {
        return { ...emptyResult, speciesQuery: '' };
    }

    // Fjern eventuelle innledende samtale-fyllord før selve kommandoen
    let prev;
    do {
        prev = working;
        const stripped = working.replace(/^(?:eg\s+ser|jeg\s+ser|det\s+er|eg\s+høyrer|jeg\s+hører|høyrer|hører|ser)\s+/i, '').trim();
        if (stripped.length >= 2) {
            working = stripped;
        }
    } while (working !== prev);

    let action = 'register';
    let isDeleteVerb = false;
    let estimated = false;
    let unknownCount = false;
    let age = null;
    let gender = null;
    let activity = null;

    // 1. Oppdag handling (set_estimated / remove / add / register)
    let m;
    if ((m = /^(?:legg\s+(?:til|te)|sett)\s+(?:at\s+)?(?:antal(?:l)?(?:et)?\s+)?(.+?)\s+(?:er\s+)?estimert$/i.exec(working))) {
        action = 'set_estimated';
        estimated = true;
        working = m[1].trim();
    } else if ((m = /^(?:sett|marker)\s+estimert(?:\s+antal(?:l)?)?\s+(?:på|for)\s+(.+)$/i.exec(working))) {
        action = 'set_estimated';
        estimated = true;
        working = m[1].trim();
    } else if ((m = /^(.+?)\s+er\s+estimert$/i.exec(working))) {
        action = 'set_estimated';
        estimated = true;
        working = m[1].trim();
    } else if ((m = /^(?:fjern|ta\s+vekk|ta\s+bort|trekk\s+(?:ifrå|ifra|frå|fra)|minus)\s+(.+)$/i.exec(working))) {
        action = 'remove';
        working = m[1].trim();
    } else if ((m = /^(?:slett|stryk)\s+(.+)$/i.exec(working))) {
        action = 'remove';
        isDeleteVerb = true;
        working = m[1].trim();
    } else if ((m = /^(?:øk|auk)\s+(.+?)\s+med\s+(.+)$/i.exec(working))) {
        action = 'add';
        working = `${m[1].trim()} ${m[2].trim()}`.trim();
    } else if ((m = /^(?:legg\s+(?:til|te)|pluss(?:\s+på)?|meir|mer)\s+(.+)$/i.exec(working))) {
        action = 'add';
        working = m[1].trim();
    } else if ((m = /^(.+?)\s+(?:til|te)$/i.exec(working))) {
        const inner = m[1].trim();
        // Bare tolk avsluttende «til/te» som «add» når det faktisk følger med et antall (f.eks. «2 gråmåker til»)
        const testCount = extractCountFromText(inner);
        if (testCount.count !== null && testCount.remainingText) {
            action = 'add';
            working = inner;
        }
    }

    // 2. Trekk ut alder FØR tallord, slik at «to k pluss» / «2k+» blir alder='2K+' og ikke count=2
    const kAgeRe = /(?<![a-zæøå0-9])(1|2|3|4|5|6|7|en|ein|ei|et|ett|to|två|tvo|tre|tri|fire|fira|fem|seks|sju|syv)\s*k\s*(\+|pluss|plus|\-|minus)?(?![a-zæøå0-9])/i;
    const kAgeMatch = kAgeRe.exec(working);
    if (kAgeMatch) {
        const num = SINGLE_DIGIT_WORDS.get(kAgeMatch[1].toLowerCase());
        const suffixRaw = (kAgeMatch[2] || '').toLowerCase();
        const suffix = (suffixRaw === '+' || suffixRaw === 'pluss' || suffixRaw === 'plus')
            ? '+'
            : ((suffixRaw === '-' || suffixRaw === 'minus') ? '-' : '');
        const candidateAge = `${num}K${suffix}`;
        if (VALID_K_AGES.has(candidateAge)) {
            age = candidateAge;
        } else if (VALID_K_AGES.has(`${num}K`)) {
            age = `${num}K`;
        }
        if (age) {
            working = working.replace(kAgeMatch[0], ' ').replace(/\s+/g, ' ').trim();
        }
    }
    if (!age) {
        const adultRe = /(?<![a-zæøå0-9])(?:adult|voksen|vaksen|ad\.?)(?![a-zæøå0-9])/i;
        const pulliRe = /(?<![a-zæøå0-9])(?:pullus|pulli|dununge)(?![a-zæøå0-9])/i;
        const eggRe = /(?<![a-zæøå0-9])egg(?![a-zæøå0-9])/i;
        if (adultRe.test(working)) {
            age = 'Adult';
            working = working.replace(adultRe, ' ').replace(/\s+/g, ' ').trim();
        } else if (pulliRe.test(working)) {
            age = 'Pulli';
            working = working.replace(pulliRe, ' ').replace(/\s+/g, ' ').trim();
        } else if (eggRe.test(working)) {
            age = 'Egg';
            working = working.replace(eggRe, ' ').replace(/\s+/g, ' ').trim();
        }
    }

    // 3. Trekk ut ukjent antall og estimert/ca.
    const unknownRe = /(?<![a-zæøå0-9])(?:ukjent|ukjend)(?:\s+antal(?:l)?)?(?![a-zæøå0-9])/i;
    if (unknownRe.test(working)) {
        unknownCount = true;
        working = working.replace(unknownRe, ' ').replace(/\s+/g, ' ').trim();
    }

    const estRe = /(?<![a-zæøå0-9])(?:estimert\s+antal(?:l)?|estimert|cirka|ca\.?|omtrent|omkring)(?![a-zæøå0-9])/i;
    if (estRe.test(working)) {
        estimated = true;
        working = working.replace(estRe, ' ').replace(/\s+/g, ' ').trim();
    } else {
        const rundtRe = /(?<![a-zæøå0-9])rundt(?=\s+(?:\d+|en|ein|ei|et|ett|to|tre|tri|fire|fira|fem|seks|sju|syv|åtte|ni|ti|tjue|tretti|førti|femti|hundre))/i;
        if (rundtRe.test(working)) {
            estimated = true;
            working = working.replace(rundtRe, ' ').replace(/\s+/g, ' ').trim();
        }
    }

    // 4. Trekk ut kjønn
    const pairRe = /(?<![a-zæøå0-9])(?:i\s+par|par)(?![a-zæøå0-9])/i;
    const hfRe = /(?<![a-zæøå0-9])(?:hunnfarg(?:et|a)|hunfarg(?:et|a)|hofarg(?:et|a))(?![a-zæøå0-9])/i;
    const maleRe = /(?<![a-zæøå0-9])(?:hannfugl(?:ar|er)?|hanfugl(?:ar|er)?|hann(?:ar|er)?|han)(?![a-zæøå0-9])/i;
    const femaleRe = /(?<![a-zæøå0-9])(?:hunnfugl(?:ar|er)?|hunfugl(?:ar|er)?|hunn(?:er)?|hun|hoa?)(?![a-zæøå0-9])/i;
    if (pairRe.test(working)) {
        gender = 'I par';
        working = working.replace(pairRe, ' ').replace(/\s+/g, ' ').trim();
    } else if (hfRe.test(working)) {
        gender = 'Hunnfarget';
        working = working.replace(hfRe, ' ').replace(/\s+/g, ' ').trim();
    } else if (maleRe.test(working)) {
        gender = 'Hann';
        working = working.replace(maleRe, ' ').replace(/\s+/g, ' ').trim();
    } else if (femaleRe.test(working)) {
        gender = 'Hunn';
        working = working.replace(femaleRe, ' ').replace(/\s+/g, ' ').trim();
    }

    // 5. Trekk ut aktivitet (enten fra eksplisitt liste eller kjente norske mønstre)
    for (const pat of ACTIVITY_VOICE_PATTERNS) {
        const am = pat.re.exec(working);
        if (am) {
            activity = typeof pat.resolve === 'function' ? pat.resolve(am) : pat.value;
            working = working.replace(am[0], ' ').replace(/\s+/g, ' ').trim();
            break;
        }
    }
    if (!activity && Array.isArray(options.activities) && options.activities.length > 0) {
        for (const opt of options.activities) {
            const label = typeof opt === 'string' ? opt : (opt?.canonical || opt?.label || opt?.value || '');
            const cleanOpt = String(label || '').trim().toLowerCase();
            if (!cleanOpt || cleanOpt.length < 4 || cleanOpt.includes(' ')) continue;
            const esc = cleanOpt.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const optRe = new RegExp(`(?<![a-zæøå0-9])${esc}(?![a-zæøå0-9])`, 'i');
            if (optRe.test(working)) {
                activity = typeof opt === 'string' ? opt : (opt.canonical || opt.value || opt.label);
                working = working.replace(optRe, ' ').replace(/\s+/g, ' ').trim();
                break;
            }
        }
    }

    // 6. Trekk ut antall (tall og norske/vestlandske tallord)
    let count = null;
    if (!unknownCount) {
        const extracted = extractCountFromText(working);
        if (extracted.count !== null) {
            count = extracted.count;
            working = extracted.remainingText;
        }
    }

    // 7. Rydd bort eventuelle bindeord fra bindeledd som «at antal ... er» / «med ...»
    working = working
        .replace(/(?<![a-zæøå0-9])(?:at|antal(?:l)?(?:et)?|er|som|med|av|på|stk\.?)(?![a-zæøå0-9])/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    const speciesQuery = working || raw;
    const hasCommandModifiers = Boolean(
        action !== 'register' ||
        count !== null ||
        unknownCount ||
        estimated ||
        age !== null ||
        gender !== null ||
        activity !== null
    );

    return {
        raw,
        action,
        isDeleteVerb,
        count,
        unknownCount,
        estimated,
        age,
        gender,
        activity,
        speciesQuery,
        hasCommandModifiers,
    };
}

