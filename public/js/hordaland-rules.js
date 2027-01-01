/**
 * Offline-first valideringsreglar for fugl i tidlegare Hordaland fylke
 * (henta frå Artsobservasjoner ValidationRule/AreaRules, AreaId: 94125).
 *
 * - Online: brukast berre til å styra varselikona (blå i / gul trekant) i
 *   artssøkeboks-lista for lokalitetar i tidlegare Hordaland. Live-validering
 *   via AO3 (/api/ao-rarity) er urørt.
 * - Offline: brukast både til varselikona i søkelista og som overstyring av
 *   den nasjonale sjeldanheitslista når det ikkje finst ferskt cacha
 *   ValidateSighting-svar for lokaliteten/området.
 */

const RULES_URL = '/data/ao-hordaland-rules.json';

// Alle tidlegare Hordaland-kommunar + samanslåtte vestlandskommunar i tidlegare Hordaland
const HORDALAND_MUNICIPALITIES = new Set([
  'alver',
  'askøy',
  'austevoll',
  'austrheim',
  'bergen',
  'bjørnafjorden',
  'bømlo',
  'eidfjord',
  'etne',
  'fedje',
  'fitjar',
  'fjell',
  'fusa',
  'granvin',
  'jondal',
  'kvam',
  'kvinnherad',
  'lindås',
  'masfjorden',
  'meland',
  'modalen',
  'odda',
  'os',
  'os (ho)',
  'osterøy',
  'radøy',
  'samnanger',
  'stord',
  'sund',
  'sveio',
  'tysnes',
  'ullensvang',
  'ulvik',
  'vaksdal',
  'voss',
  'øygarden',
]);

let rulesData = null;
let rulesBySci = null;
let loadPromise = null;

function buildSciIndex(data) {
  const map = new Map();
  if (!data || typeof data !== 'object') return map;
  for (const [tid, entry] of Object.entries(data)) {
    const sci = typeof entry?.sci === 'string' ? entry.sci.trim().toLowerCase() : '';
    if (sci && !map.has(sci)) {
      map.set(sci, tid);
    }
  }
  return map;
}

/**
 * Last inn /data/ao-hordaland-rules.json éin gong og hald i minnet.
 * Feiler stille (returnerer null) viss fila ikkje kan hentast.
 */
export async function loadHordalandRules() {
  if (rulesData) return rulesData;
  if (loadPromise) return loadPromise;
  if (typeof fetch !== 'function') return null;

  loadPromise = (async () => {
    try {
      const resp = await fetch(RULES_URL);
      if (!resp.ok) return null;
      const parsed = await resp.json();
      if (parsed && typeof parsed === 'object') {
        rulesData = parsed;
        rulesBySci = buildSciIndex(parsed);
        return rulesData;
      }
      return null;
    } catch {
      return null;
    } finally {
      loadPromise = null;
    }
  })();
  return loadPromise;
}

/** Berre for einingstestar: set regeldata synkront (eller null for å nullstilla). */
export function setHordalandRulesForTest(data) {
  rulesData = data && typeof data === 'object' ? data : null;
  rulesBySci = rulesData ? buildSciIndex(rulesData) : null;
  loadPromise = null;
}

export function getLoadedHordalandRules() {
  return rulesData;
}

function todayMmDd() {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${m}-${day}`;
}

function toMmDd(dateStr) {
  if (typeof dateStr === 'string') {
    const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
    if (iso) return `${iso[2]}-${iso[3]}`;
    const mmdd = /^(\d{2})-(\d{2})$/.exec(dateStr.trim());
    if (mmdd) return `${mmdd[1]}-${mmdd[2]}`;
  }
  return todayMmDd();
}

/**
 * Sjekkar om `mmDd` ("MM-DD") ligg innanfor `period` ("MM-DD..MM-DD"),
 * inkludert sesongperiodar som kryssar nyttår (t.d. "12-01..02-29").
 */
export function isDateInPeriod(mmDd, period) {
  if (!period || typeof period !== 'string') return true;
  const m = /^(\d{2}-\d{2})\.\.(\d{2}-\d{2})$/.exec(period.trim());
  if (!m) return true;
  const [, start, end] = m;
  if (start <= end) {
    return mmDd >= start && mmDd <= end;
  }
  // Kryssar nyttår
  return mmDd >= start || mmDd <= end;
}

function normalizeMunicipality(name) {
  return typeof name === 'string' ? name.trim().toLowerCase() : '';
}

function splitAreaTokens(areaStr) {
  if (!areaStr || typeof areaStr !== 'string') return [];
  return areaStr.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
}

function isCountyWideRule(rule) {
  const tokens = splitAreaTokens(rule?.area);
  if (tokens.length === 0) return true;
  return tokens.every((tok) => tok === 'hordaland');
}

function areaMatchesMunicipality(rule, munLower) {
  if (!munLower) return false;
  const tokens = splitAreaTokens(rule?.area);
  if (tokens.length === 0) return false;
  return tokens.some((tok) => {
    if (tok === munLower) return true;
    if ((munLower === 'os' || munLower === 'os (ho)') && (tok === 'os' || tok === 'os (ho)')) {
      return true;
    }
    return false;
  });
}

function ruleStrictnessRank(rule) {
  const warningRank = rule?.warning === '30' ? 2 : (rule?.warning === '20' ? 1 : 0);
  const evidenceRank = rule?.evidence ? 1 : 0;
  const committeeRank = rule?.committee === 'NSKF' ? 2 : (rule?.committee === 'LRSK' ? 1 : 0);
  return warningRank * 100 + evidenceRank * 10 + committeeRank;
}

function resolveEntry(taxonOrItem, data, sciIndex) {
  if (taxonOrItem == null) return null;
  if (typeof taxonOrItem === 'object') {
    const tid = taxonOrItem.taxonId ?? taxonOrItem.id;
    if (tid != null && data[String(tid)]) {
      return data[String(tid)];
    }
    const sciCandidates = [taxonOrItem.latinName, taxonOrItem.scientificName, taxonOrItem.latin];
    for (const rawSci of sciCandidates) {
      const sci = typeof rawSci === 'string' ? rawSci.trim().toLowerCase() : '';
      if (!sci) continue;
      const mappedId = sciIndex ? sciIndex.get(sci) : null;
      if (mappedId && data[mappedId]) return data[mappedId];
      for (const entry of Object.values(data)) {
        if (typeof entry?.sci === 'string' && entry.sci.trim().toLowerCase() === sci) {
          return entry;
        }
      }
    }
    if (taxonOrItem.parentId != null && data[String(taxonOrItem.parentId)]) {
      return data[String(taxonOrItem.parentId)];
    }
    return null;
  }
  return data[String(taxonOrItem)] || null;
}

/**
 * Finn AO-taxonId for eit artsobjekt (inkl. underartar utan taxonId i norske_arter.json)
 * via oppslag på vitskapleg namn i ao-hordaland-rules.json.
 */
export function getHordalandTaxonId(taxonOrItem) {
  if (!taxonOrItem) return null;
  if (typeof taxonOrItem !== 'object') return Number(taxonOrItem) || null;
  const direct = taxonOrItem.taxonId ?? taxonOrItem.id;
  if (direct != null) return Number(direct) || null;
  if (rulesBySci) {
    const sciCandidates = [taxonOrItem.latinName, taxonOrItem.scientificName, taxonOrItem.latin];
    for (const rawSci of sciCandidates) {
      const sci = typeof rawSci === 'string' ? rawSci.trim().toLowerCase() : '';
      if (!sci) continue;
      const mappedId = rulesBySci.get(sci);
      if (mappedId) return Number(mappedId) || null;
    }
  }
  return null;
}

/**
 * Slår opp aktiv regel for `(taxonOrItem, dateStr, municipalityName)` i Hordaland-reglane.
 * Returnerer `{ rule, taxon }` eller `null` når reglar ikkje er lasta / arten manglar.
 */
export function lookupHordalandRule(taxonOrItem, dateStr = null, municipalityName = null, dataOverride = null) {
  const data = dataOverride || rulesData;
  if (!data || taxonOrItem == null) return null;
  const sciIndex = dataOverride ? null : rulesBySci;
  const entry = resolveEntry(taxonOrItem, data, sciIndex);
  if (!entry || !Array.isArray(entry.rules) || entry.rules.length === 0) return null;

  const mmDd = toMmDd(dateStr);
  const active = entry.rules.filter((r) => r && isDateInPeriod(mmDd, r.period));
  if (active.length === 0) return null;

  const munLower = normalizeMunicipality(municipalityName);
  const munMatches = munLower
    ? active.filter((r) => !isCountyWideRule(r) && areaMatchesMunicipality(r, munLower))
    : [];

  const candidates = munMatches.length > 0
    ? munMatches
    : active.filter((r) => isCountyWideRule(r));

  if (candidates.length === 0) {
    // Ingen rein fylkesregel og inga kommunetreff (t.d. ukjend kommune for
    // artar som er «Vanlig» i enkelte kommunar og «Sparsom» i andre, som
    // pilfink, toppskarv og skjærpiplerke): berre bruk reglane viss alle aktive
    // reglar er samde om same varselnivå — elles unngår me falske varsel.
    if (active.length === 1) {
      return { rule: active[0], taxon: entry };
    }
    const levels = new Set(active.map((r) => classifyHordalandRule(r)));
    if (levels.size !== 1) return null;
  }

  const pool = candidates.length > 0 ? candidates : active;
  let best = pool[0];
  let bestRank = ruleStrictnessRank(best);
  for (let i = 1; i < pool.length; i += 1) {
    const rank = ruleStrictnessRank(pool[i]);
    if (rank > bestRank) {
      best = pool[i];
      bestRank = rank;
    }
  }

  return { rule: best, taxon: entry };
}

/**
 * Klassifiserer ein Hordaland-regel til varselikon-nivå:
 * - 'rare' (gul trekant): warning === '30' eller evidence er sett
 * - 'scarce' (blå i): warning === '20' (utan '30' eller evidence)
 * - null (ingen ikon): elles (t.d. "Vanlig" / "Svært vanlig", inkl. berre committee)
 */
export function classifyHordalandRule(rule) {
  if (!rule || typeof rule !== 'object') return null;
  if (rule.warning === '30' || Boolean(rule.evidence)) return 'rare';
  if (rule.warning === '20') return 'scarce';
  return null;
}

/**
 * Formaterer detaljtekst for ei Hordaland-varsling:
 * `state` og – der det finst – `committee` (LRSK/NSKF) og `evidence` (Beskrivelse/Dokumentasjon).
 */
export function formatHordalandRuleLabel(rule) {
  if (!rule || typeof rule !== 'object') return '';
  const stateText = typeof rule.state === 'string' ? rule.state.trim() : '';
  const extras = [];
  if (rule.committee) extras.push(rule.committee);
  if (rule.evidence) extras.push(rule.evidence);
  if (stateText && extras.length > 0) return `${stateText} (${extras.join(' · ')})`;
  if (stateText) return stateText;
  return extras.join(' · ');
}

/**
 * Finn kommune og om valt lokalitet i `state` ligg i tidlegare Hordaland.
 */
export function resolveHordalandSiteContext(state) {
  if (!state) return { inHordaland: false, municipality: null };

  const placeId = state.currentPlaceId != null ? String(state.currentPlaceId) : null;
  let site = null;
  if (placeId) {
    const pools = [state.currentAoSites, state.lastBboxSites, state.unfilteredAoSites];
    for (const pool of pools) {
      if (!Array.isArray(pool)) continue;
      const hit = pool.find((s) => s && s.id != null && String(s.id) === placeId);
      if (hit) {
        site = hit;
        break;
      }
    }
  }

  const municipality = (
    state.currentPlaceMunicipality
    || state.currentPlaceCoords?.municipality
    || site?.municipality
    || site?.raw?.municipalityName
    || site?.raw?.MunicipalityName
    || null
  );
  const county = (
    state.currentPlaceCounty
    || state.currentPlaceCoords?.county
    || site?.county
    || site?.raw?.countyName
    || site?.raw?.CountyName
    || null
  );
  const areas = typeof state.currentPlaceAreas === 'string' ? state.currentPlaceAreas : '';

  const countyLower = typeof county === 'string' ? county.trim().toLowerCase() : '';
  if (countyLower) {
    if (countyLower.includes('hordaland')) {
      return { inHordaland: true, municipality };
    }
    if (!countyLower.includes('vestland')) {
      return { inHordaland: false, municipality };
    }
  }

  const munLower = normalizeMunicipality(municipality);
  if (munLower && HORDALAND_MUNICIPALITIES.has(munLower)) {
    return { inHordaland: true, municipality };
  }

  if (areas) {
    const areaTokens = splitAreaTokens(areas);
    const matchedMun = areaTokens.find((tok) => HORDALAND_MUNICIPALITIES.has(tok)) || null;
    if (matchedMun || areaTokens.includes('hordaland')) {
      return { inHordaland: true, municipality: municipality || matchedMun };
    }
  }

  return { inHordaland: false, municipality };
}

/**
 * Returnerer:
 * - `{ level: 'rare' | 'scarce', label: string }` når Hordaland-regelen gir ikon
 * - `null` når lokaliteten er i Hordaland og arten har ein regel utan ikon (t.d. "Vanlig")
 * - `undefined` når reglar ikkje gjeld (utanfor Hordaland, ikkje lasta, eller arten manglar)
 */
export function getHordalandRarityBadgeInfo(taxonOrItem, state, dateStr = null) {
  if (!rulesData || taxonOrItem == null) return undefined;
  const ctx = resolveHordalandSiteContext(state);
  if (!ctx.inHordaland) return undefined;

  const hit = lookupHordalandRule(taxonOrItem, dateStr, ctx.municipality);
  if (!hit) return undefined;

  const level = classifyHordalandRule(hit.rule);
  if (!level) return null;
  return { level, label: formatHordalandRuleLabel(hit.rule) };
}

/**
 * Offline-varsel for `rarity.js` (både sjeldan/'warning' og sparsam/'info') når
 * brukaren er offline og ikkje har ferskt cacha `ValidateSighting`-svar.
 * Returnerer `{ level: 'warning' | 'info', msg: { Header, Body } }` eller `null`.
 */
export function getHordalandOfflineAlert(taxonOrItem, state, dateStr = null) {
  if (!rulesData || taxonOrItem == null) return null;
  const ctx = resolveHordalandSiteContext(state);
  if (!ctx.inHordaland) return null;

  const hit = lookupHordalandRule(taxonOrItem, dateStr, ctx.municipality);
  if (!hit) return null;

  const kind = classifyHordalandRule(hit.rule);
  if (!kind) return null;

  const header = formatHordalandRuleLabel(hit.rule);
  const parts = [];
  if (hit.rule.committee) parts.push(`Komité: ${hit.rule.committee}`);
  if (hit.rule.evidence) parts.push(`Krav: ${hit.rule.evidence}`);
  if (hit.rule.period) parts.push(`Periode: ${hit.rule.period}`);
  if (hit.rule.area && !isCountyWideRule(hit.rule)) parts.push(`Område: ${hit.rule.area}`);
  return {
    level: kind === 'rare' ? 'warning' : 'info',
    msg: {
      Header: header || (kind === 'rare' ? 'Sjeldan i Hordaland' : 'Sparsam i Hordaland'),
      Body: parts.join(' · ') || 'Lokal valideringsregel for tidlegare Hordaland.',
    },
  };
}

/**
 * Offline-varselboks for `rarity.js` når brukaren er offline og ikkje har
 * ferskt cacha `ValidateSighting`-svar. Returnerer `{ Header, Body }` eller `null`.
 */
export function getHordalandOfflineWarning(taxonOrItem, state, dateStr = null) {
  const alert = getHordalandOfflineAlert(taxonOrItem, state, dateStr);
  return alert && alert.level === 'warning' ? alert.msg : null;
}
