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

export const AUTO_SELECT_THRESHOLD = 0.80;
export const MIN_CANDIDATE_SCORE = 0.42;
export const MAX_CANDIDATES = 4;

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

    // Vanlige ortografiske og dialektale ekvivalenser på hele strengen
    text = text
        .replace(/kvit/g, 'vit')
        .replace(/hvit/g, 'vit')
        .replace(/fjøre/g, 'fjere')
        .replace(/fjære/g, 'fjere')
        .replace(/skj/g, 'sj')
        .replace(/øy/g, 'ø')
        .replace(/au/g, 'ø')
        .replace(/ei/g, 'e')
        .replace(/æ/g, 'e');

    if (mode === 'species') {
        text = text
            .replace(/song/g, 'sang')
            .replace(/vinge/g, 'ving')
            .replace(/veng/g, 'ving')
            .replace(/trast/g, 'trost')
            .replace(/måse/g, 'måke')
            .replace(/mås(?=\b|\s)/g, 'måk')
            .replace(/\bstare\b/g, 'ster')
            .replace(/stær/g, 'ster')
            .replace(/dvergfalk/g, 'dvergfalk')
            .replace(/svaler/g, 'svale');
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

/**
 * Beregner en likhetsscore i [0, 1] mellom to ferdig normaliserte strenger/former.
 * Kombinerer sammenslått (compact) Levenshtein-likhet, ord-basert likhet og
 * presis delstreng-/ordtreff for lengre fraser.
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

    // 1. Compact Levenshtein (tåler særskriving som «blå meis» vs «blåmeis»)
    const maxLen = Math.max(queryNorm.compact.length, targetNorm.compact.length);
    const dist = levenshteinDistance(queryNorm.compact, targetNorm.compact);
    let score = Math.max(0, 1 - dist / maxLen);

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
                antallFunn: sp.antallFunn || 0,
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

                const subRawNb = sub.norwegian || sub.taxonName || '';
                const subNb = subRawNb
                    ? formatSubspeciesBokmal(subRawNb, nbName)
                    : `${nbName}, ${sub.latin}`;
                const subNn = sub.nynorsk || (subRawNb
                    ? formatSubspeciesNynorsk(subRawNb, nbName, nnName)
                    : subNb);

                // Underartsnavn uten foreldrenavn eller latinsk siste ledd (f.eks. «cabaret»)
                const latinParts = String(sub.latin).trim().split(/\s+/);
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
                    latin: sub.latin,
                    antallFunn: sub.antallFunn || 0,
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
 * Matcher en tale-transkripsjon mot hele listen av arter og underarter (Modus A).
 *
 * @param {string} transcript
 * @param {Array<object>} speciesListOrTargets — rå norske_arter.json eller forhåndsbygde mål fra buildAllSpeciesTargets()
 * @param {{ lang?: 'nb' | 'nn', maxCandidates?: number, minScore?: number, autoSelectThreshold?: number }} [options]
 */
export function matchSpeciesTranscript(transcript, speciesListOrTargets, options = {}) {
    const lang = options.lang || 'nn';
    const maxCandidates = options.maxCandidates ?? MAX_CANDIDATES;
    const minScore = options.minScore ?? MIN_CANDIDATE_SCORE;
    const autoSelectThreshold = options.autoSelectThreshold ?? AUTO_SELECT_THRESHOLD;

    const rawTranscript = String(transcript || '').trim();
    const rawLower = rawTranscript.toLowerCase();
    const queryNorm = normalizeNorwegianSpeech(rawTranscript, { mode: 'species' });

    if (!queryNorm.compact || !Array.isArray(speciesListOrTargets) || speciesListOrTargets.length === 0) {
        return {
            transcript: rawTranscript,
            normalizedTranscript: queryNorm.normalized,
            topMatch: null,
            candidates: [],
            autoSelect: false,
            confidence: 0,
        };
    }

    const targets = speciesListOrTargets[0]?.normalizedVariants
        ? speciesListOrTargets
        : buildAllSpeciesTargets(speciesListOrTargets, lang);

    const scored = [];

    for (const target of targets) {
        let bestScore = 0;
        let matchedVariant = target.label;

        for (let i = 0; i < target.normalizedVariants.length; i++) {
            const nv = target.normalizedVariants[i];
            const s = fuzzyScore(queryNorm, nv.norm, rawLower, nv.rawLower);
            if (s > bestScore) {
                bestScore = s;
                matchedVariant = target.variants[i];
            }
        }

        if (bestScore >= minScore) {
            scored.push({
                item: target.raw,
                target,
                label: target.label,
                latin: target.latin,
                isSubspecies: target.isSubspecies,
                score: bestScore,
                confidence: Math.round(bestScore * 100),
                matchedVariant,
            });
        }
    }

    scored.sort((a, b) => {
        if (Math.abs(b.score - a.score) > 0.008) {
            return b.score - a.score;
        }
        // Ved tilnærmet uavgjort: hovedart slår underart, og mer vanlige arter slår sjeldne
        if (a.isSubspecies !== b.isSubspecies) {
            return a.isSubspecies ? 1 : -1;
        }
        return (b.target.antallFunn || 0) - (a.target.antallFunn || 0);
    });

    const candidates = scored.slice(0, maxCandidates).map(({ target, ...rest }) => rest);
    const topMatch = candidates[0] || null;
    const runnerUp = candidates[1] || null;

    // Auto-velg når konfidensen er over 80 % og toppkandidaten skiller seg klart fra nr. 2
    // (eller er tilnærmet eksakt treff >= 94 %)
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

    const rawTranscript = String(transcript || '').trim();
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
