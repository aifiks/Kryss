/**
 * Utvida taleregistrering via ekstern KI-assistent på brukaren si eiga eining
 * (t.d. Microsoft Copilot, Google Gemini eller iPhone Snarvegar).
 *
 * Reine hjelpefunksjonar for:
 *  - Parsing av djupe lenkjer (/#import?... eller query-parametrar)
 *  - Lokal samanstilling og validering av lokalitetar (fortløpande nedlasta,
 *    private og offline-bufra i IndexedDB)
 *  - Artsobservasjoner sine reglar for alle 10 artsgrupper (inkludert at
 *    fuglar òg kan registrerast på gyldige private lokalitetar)
 *  - Validering av art, aktivitet, alder/livsstadium, kjønn, tal, eining, metode og tid
 *  - Trygg retur-URL-validering og strukturert feil- og oppfølgingskontrakt
 *
 * Heilt utan KI-kall eller API-nøklar i Kryss — all KI-tolking skjer i
 * brukaren sin eigen assistent, medan Kryss validerer lokalt og ber om
 * stadfesting før funnet vert lagt til i lista.
 */

import { normaliserArtsgruppeLister, FUGL_STANDARD_LISTER } from './gruppe-skjema.js';
import {
  activityBokmalName,
  activityDisplayName,
  ageBokmalName,
  ageDisplayName,
  genderBokmalName,
  genderDisplayName,
  unitBokmalName,
  unitDisplayName,
  discoveryMethodBokmalName,
  discoveryMethodDisplayName,
  speciesDisplayName,
} from './storage.js';

/** Alle 10 artsgrupper støtta i Kryss og Artsobservasjoner.no. */
export const KI_SPECIES_GROUPS = Object.freeze([
  {
    id: '8',
    nameNb: 'Fugler',
    nameNn: 'Fuglar',
    icon: '🦉',
    requiresPrivateSite: false,
    aliases: ['8', 'fugl', 'fugler', 'fuglar', 'bird', 'birds', 'aves'],
  },
  {
    id: '11',
    nameNb: 'Pattedyr',
    nameNn: 'Pattedyr',
    icon: '🦌',
    requiresPrivateSite: true,
    aliases: ['11', 'pattedyr', 'mammal', 'mammals'],
  },
  {
    id: '9',
    nameNb: 'Amfibier og reptiler',
    nameNn: 'Amfibium og reptil',
    icon: '🐸',
    requiresPrivateSite: true,
    aliases: ['9', 'amfibier og reptiler', 'amfibium og reptil', 'amfibier', 'amfibium', 'reptiler', 'reptil', 'krypdyr', 'amphibians', 'reptiles'],
  },
  {
    id: '14',
    nameNb: 'Fisk',
    nameNn: 'Fisk',
    icon: '🐟',
    requiresPrivateSite: true,
    aliases: ['14', 'fisk', 'fisker', 'fiskar', 'fish'],
  },
  {
    id: '7',
    nameNb: 'Virvelløse dyr',
    nameNn: 'Virvellause dyr',
    icon: '🦋',
    requiresPrivateSite: true,
    aliases: ['7', 'virvelløse dyr', 'virvellause dyr', 'virvelløse', 'virvellause', 'insekter', 'insekt', 'sommerfugler', 'sommarfuglar', 'edderkopper', 'invertebrates'],
  },
  {
    id: '1',
    nameNb: 'Karplanter',
    nameNn: 'Karplantar',
    icon: '🌿',
    requiresPrivateSite: true,
    aliases: ['1', 'karplanter', 'karplantar', 'planter', 'plantar', 'blomster', 'blomar', 'plants', 'vascular plants'],
  },
  {
    id: '4',
    nameNb: 'Sopp',
    nameNn: 'Sopp',
    icon: '🍄',
    requiresPrivateSite: true,
    aliases: ['4', 'sopp', 'sopper', 'soppar', 'fungi', 'mushrooms'],
  },
  {
    id: '2',
    nameNb: 'Moser',
    nameNn: 'Mosar',
    icon: '🪴',
    requiresPrivateSite: true,
    aliases: ['2', 'moser', 'mosar', 'mose', 'moss', 'bryophytes'],
  },
  {
    id: '3',
    nameNb: 'Lav',
    nameNn: 'Lav',
    icon: '🪨',
    requiresPrivateSite: true,
    aliases: ['3', 'lav', 'lichen', 'lichens'],
  },
  {
    id: '5',
    nameNb: 'Alger',
    nameNn: 'Algar',
    icon: '🌊',
    requiresPrivateSite: true,
    aliases: ['5', 'alger', 'algar', 'alge', 'algae'],
  },
]);

export const KI_ERROR_CODES = Object.freeze({
  OK: 'OK',
  MISSING_REQUIRED_FIELDS: 'MISSING_REQUIRED_FIELDS',
  INVALID_GROUP: 'INVALID_GROUP',
  SPECIES_NOT_FOUND: 'SPECIES_NOT_FOUND',
  SPECIES_AMBIGUOUS: 'SPECIES_AMBIGUOUS',
  LOCATION_NOT_FOUND: 'LOCATION_NOT_FOUND',
  LOCATION_AMBIGUOUS: 'LOCATION_AMBIGUOUS',
  LOCATION_REQUIRES_PRIVATE_SITE: 'LOCATION_REQUIRES_PRIVATE_SITE',
  FIELD_NOT_SUPPORTED_FOR_GROUP: 'FIELD_NOT_SUPPORTED_FOR_GROUP',
  INVALID_ACTIVITY: 'INVALID_ACTIVITY',
  AMBIGUOUS_ACTIVITY: 'AMBIGUOUS_ACTIVITY',
  INVALID_STAGE: 'INVALID_STAGE',
  AMBIGUOUS_STAGE: 'AMBIGUOUS_STAGE',
  INVALID_GENDER: 'INVALID_GENDER',
  INVALID_PAIR_COUNT: 'INVALID_PAIR_COUNT',
  INVALID_COUNT: 'INVALID_COUNT',
  INVALID_UNIT: 'INVALID_UNIT',
  INVALID_METHOD: 'INVALID_METHOD',
  INVALID_DATETIME: 'INVALID_DATETIME',
});

/** Tillatne protokollar for automatisk retur til ekstern assistent på iOS og Android. */
export const ALLOWED_RETURN_SCHEMES = Object.freeze([
  'https:',
  'shortcuts:',
  'ms-copilot:',
  'copilot:',
  'googleapp:',
  'gemini:',
  'googleassistant:',
  'chatgpt:',
  'claude:',
  'perplexity:',
  'intent:',
  'kryss-callback:',
]);

const BLOCKED_RETURN_SCHEMES = new Set([
  'javascript:',
  'data:',
  'vbscript:',
  'file:',
  'blob:',
  'about:',
  'filesystem:',
  'jar:',
]);

const MAX_FIELD_LEN = 300;
const MAX_COMMENT_LEN = 1200;
const MAX_RETURN_URL_LEN = 2048;

export function normalizeText(str) {
  return String(str ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function clampString(val, maxLen = MAX_FIELD_LEN) {
  if (val == null) return '';
  return String(val).trim().slice(0, maxLen);
}

function parseBoolParam(raw) {
  if (raw == null || raw === '') return null;
  const norm = normalizeText(raw);
  if (['1', 'true', 'ja', 'yes', 'on', 'y', 'j'].includes(norm)) return true;
  if (['0', 'false', 'nei', 'no', 'off', 'n'].includes(norm)) return false;
  return null;
}

function levenshtein(a, b) {
  const s = String(a || '');
  const t = String(b || '');
  if (s === t) return 0;
  if (!s.length) return t.length;
  if (!t.length) return s.length;
  const prev = Array.from({ length: t.length + 1 }, (_, i) => i);
  const curr = new Array(t.length + 1);
  for (let i = 1; i <= s.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= t.length; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= t.length; j++) prev[j] = curr[j];
  }
  return prev[t.length];
}

export function getSpeciesGroupMeta(groupId) {
  const gid = String(groupId ?? '').trim();
  return KI_SPECIES_GROUPS.find((g) => g.id === gid) || null;
}

export function speciesGroupLabel(groupId, lang = 'nn') {
  const meta = getSpeciesGroupMeta(groupId);
  if (!meta) return String(groupId || '');
  return lang === 'nn' ? meta.nameNn : meta.nameNb;
}

export function resolveSpeciesGroupInput(rawGroup) {
  const trimmed = clampString(rawGroup, 80);
  if (!trimmed) {
    return { ok: true, specified: false, groupId: null, groupMeta: null };
  }
  const norm = normalizeText(trimmed);
  for (const g of KI_SPECIES_GROUPS) {
    if (g.id === trimmed || g.aliases.includes(norm) || normalizeText(g.nameNb) === norm || normalizeText(g.nameNn) === norm) {
      return { ok: true, specified: true, groupId: g.id, groupMeta: g };
    }
  }
  // Prøv deltreff på artsgruppenamn (t.d. «amfibier», «karplante»)
  const partial = KI_SPECIES_GROUPS.filter((g) =>
    normalizeText(g.nameNb).includes(norm) || normalizeText(g.nameNn).includes(norm)
  );
  if (partial.length === 1) {
    return { ok: true, specified: true, groupId: partial[0].id, groupMeta: partial[0] };
  }
  return {
    ok: false,
    specified: true,
    groupId: null,
    groupMeta: null,
    raw: trimmed,
    errorCode: KI_ERROR_CODES.INVALID_GROUP,
  };
}

function readFirstParam(params, keys, maxLen = MAX_FIELD_LEN) {
  for (const key of keys) {
    if (params.has(key)) {
      const v = clampString(params.get(key), maxLen);
      if (v !== '') return v;
    }
  }
  return '';
}

function extractImportSearchParams(input) {
  let hash = '';
  let search = '';
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) return { isImport: false, params: new URLSearchParams(), source: 'none' };
    try {
      const url = new URL(trimmed, 'https://kryss.ifix.no');
      hash = url.hash || '';
      search = url.search || '';
    } catch {
      // Kan vera berre hash eller query-streng
      if (trimmed.startsWith('#')) {
        hash = trimmed;
      } else if (trimmed.startsWith('?')) {
        search = trimmed;
      } else if (trimmed.includes('=')) {
        search = `?${trimmed}`;
      } else {
        return { isImport: false, params: new URLSearchParams(), source: 'none' };
      }
    }
  } else if (input && typeof input === 'object') {
    hash = String(input.hash || '');
    search = String(input.search || '');
  } else {
    return { isImport: false, params: new URLSearchParams(), source: 'none' };
  }

  // 1. Djup lenkje i hash: #import?art=... eller #import/?art=... eller #ki-import?...
  const hashClean = hash.replace(/^#/, '');
  const hashImportMatch = hashClean.match(/^(?:\/)?(?:import|ki-import|ki)(?:\/)?(?:\?(.*))?$/i);
  if (hashImportMatch) {
    const params = new URLSearchParams(hashImportMatch[1] || '');
    // Flett eventuelle query-parametrar frå URL-en dersom dei ikkje står i hashen
    const queryParams = new URLSearchParams(search.replace(/^\?/, ''));
    for (const [k, v] of queryParams.entries()) {
      if (!params.has(k)) params.set(k, v);
    }
    return { isImport: true, params, source: 'hash' };
  }

  // 2. Query-parametrar på / eller /arter.html
  const queryParams = new URLSearchParams(search.replace(/^\?/, ''));
  const explicitFlag =
    parseBoolParam(queryParams.get('import')) === true ||
    parseBoolParam(queryParams.get('ki')) === true ||
    parseBoolParam(queryParams.get('ki_import')) === true ||
    normalizeText(queryParams.get('mode')) === 'ki-import';

  const hasObsFields = Boolean(
    queryParams.get('art') ||
    queryParams.get('species') ||
    queryParams.get('taxonId') ||
    queryParams.get('lokalitet') ||
    queryParams.get('place') ||
    queryParams.get('siteId')
  );
  const hasAssistantMeta = Boolean(
    queryParams.get('returnUrl') ||
    queryParams.get('return_url') ||
    queryParams.get('callback') ||
    queryParams.get('replyUrl') ||
    queryParams.get('assistent') ||
    queryParams.get('assistant')
  );

  if (explicitFlag || (hasObsFields && hasAssistantMeta)) {
    return { isImport: true, params: queryParams, source: 'query' };
  }

  return { isImport: false, params: new URLSearchParams(), source: 'none' };
}

/**
 * Sjekk raskt om ei adresse/location inneheld ein djup import-lenkje frå KI-assistent.
 */
export function hasKiImportDeepLink(input) {
  return extractImportSearchParams(input).isImport;
}

/**
 * Parse URL-parametrar eller djup lenkje (/#import?... eller ?import=1&...)
 * til eit normalisert råutkast for lokal validering.
 */
export function parseKiImportUrl(input) {
  const { isImport, params, source } = extractImportSearchParams(input);
  if (!isImport) return null;

  const returnUrl = readFirstParam(
    params,
    ['returnUrl', 'return_url', 'callback', 'callbackUrl', 'callback_url', 'replyUrl', 'reply_url'],
    MAX_RETURN_URL_LEN,
  );
  const autoReturnParam = parseBoolParam(readFirstParam(params, ['autoReturn', 'auto_return'], 20));
  const estimatedParam = parseBoolParam(readFirstParam(params, ['ca', 'cirka', 'estimert', 'estimated', 'approx'], 20));
  const unknownCountParam = parseBoolParam(readFirstParam(params, ['ukjentAntall', 'ukjent_antal', 'ukjent', 'unknownCount', 'unknown_count'], 20));

  return {
    source,
    species: readFirstParam(params, ['art', 'species', 'taxon', 'artsnavn', 'artsnamn']),
    taxonId: readFirstParam(params, ['taxonId', 'taxon_id', 'artId', 'speciesId'], 40),
    location: readFirstParam(params, ['lokalitet', 'sted', 'stad', 'place', 'site', 'lokasjon', 'location']),
    siteId: readFirstParam(params, ['siteId', 'site_id', 'placeId', 'place_id', 'lokalitetsId', 'lokalitetId'], 40),
    group: readFirstParam(params, ['artsgruppe', 'gruppe', 'group', 'speciesGroup', 'speciesGroupId', 'artsgruppeId'], 80),
    activity: readFirstParam(params, ['aktivitet', 'activity', 'atferd', 'åtferd', 'aktivitetskategori', 'activityId']),
    stage: readFirstParam(params, ['alder', 'stadium', 'livsstadium', 'age', 'stage', 'alderStadium']),
    gender: readFirstParam(params, ['kjonn', 'kjønn', 'gender', 'sex'], 80),
    count: readFirstParam(params, ['antall', 'antal', 'count', 'quantity', 'qty'], 40),
    estimated: estimatedParam === true,
    unknownCount: unknownCountParam === true,
    unit: readFirstParam(params, ['enhet', 'eining', 'unit'], 80),
    discoveryMethod: readFirstParam(params, ['metode', 'funnmate', 'funnmåte', 'method', 'discoveryMethod'], 120),
    comment: readFirstParam(params, ['kommentar', 'merknad', 'comment', 'note'], MAX_COMMENT_LEN),
    privateComment: readFirstParam(params, ['privatKommentar', 'privat_kommentar', 'privateComment', 'private_comment'], MAX_COMMENT_LEN),
    date: readFirstParam(params, ['dato', 'date'], 30),
    time: readFirstParam(params, ['fra', 'tid', 'kl', 'time', 'fromTime', 'startTime'], 20),
    timeTo: readFirstParam(params, ['til', 'tilTid', 'timeTo', 'endTime'], 20),
    assistant: readFirstParam(params, ['assistent', 'assistant', 'source', 'kilde', 'kjelde'], 60),
    returnUrl,
    autoReturn: autoReturnParam !== null ? autoReturnParam : Boolean(returnUrl),
    requestId: readFirstParam(params, ['requestId', 'request_id', 'state', 'nonce'], 120),
  };
}

/**
 * Normaliser eit lokalitetsobjekt frå ulike lokale lager i Kryss
 * (live bbox, eigne private, ao_bbox_cache_v1, IndexedDB offline).
 */
export function normalizeLocationEntry(raw, defaultSource = 'cached') {
  if (!raw || typeof raw !== 'object') return null;
  const name = clampString(raw.name || raw.siteName || raw.title || '', 200);
  const id = raw.id != null && raw.id !== '' ? String(raw.id).trim() : (raw.siteId != null && raw.siteId !== '' ? String(raw.siteId).trim() : null);
  if (!name && !id) return null;
  const lat = Number(raw.lat ?? raw.latitude ?? raw.coords?.lat);
  const lon = Number(raw.lon ?? raw.longitude ?? raw.coords?.lon);
  const acc = Number(raw.acc ?? raw.accuracy ?? raw.radius ?? raw.coords?.acc);
  const isMine = Boolean(raw.isMine || raw.fraAo3);
  const isPrivate = raw.isPrivate === true || (isMine && raw.isPrivate !== false);
  const isSuper = Boolean(raw.isSuper);
  const polygon = Array.isArray(raw.polygon) ? raw.polygon : (Array.isArray(raw.coords?.polygon) ? raw.coords.polygon : null);
  const municipality = clampString(raw.municipality || raw.kommune || '', 120);
  const county = clampString(raw.county || raw.fylke || '', 120);
  const source = raw._kiSource || raw.source || defaultSource;
  return {
    id,
    name: name || (id ? `Lokalitet #${id}` : ''),
    lat: Number.isFinite(lat) ? lat : null,
    lon: Number.isFinite(lon) ? lon : null,
    acc: Number.isFinite(acc) && acc >= 0 ? acc : null,
    isMine,
    isPrivate,
    isSuper,
    polygon,
    municipality,
    county,
    distanceKm: Number.isFinite(Number(raw.distanceKm)) ? Number(raw.distanceKm) : null,
    source,
    raw,
  };
}

function haversineKm(lat1, lon1, lat2, lon2) {
  if (![lat1, lon1, lat2, lon2].every(Number.isFinite)) return null;
  const dLat = (lat2 - lat1) * 111.32;
  const dLon = (lon2 - lon1) * 111.32 * Math.cos((lat1 * Math.PI) / 180);
  return Math.hypot(dLat, dLon);
}

/**
 * Les lokalitetar som ligg lagra lokalt i localStorage (eigne private + 7-dagars bbox-cache)
 * utan å gjera nokon nettverkskall.
 */
export function readStoredLocalLocations(storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  const privateSites = [];
  const bboxSites = [];
  if (!storage || typeof storage.getItem !== 'function') {
    return { privateSites, bboxSites };
  }
  try {
    const rawPriv = storage.getItem('ao_private_sites');
    if (rawPriv) {
      const parsed = JSON.parse(rawPriv);
      const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.sites) ? parsed.sites : []);
      for (const s of list) {
        if (s && typeof s === 'object') {
          privateSites.push({ ...s, isMine: true, isPrivate: s.isPrivate !== false, _kiSource: 'private' });
        }
      }
    }
  } catch { /* korrupt lokal lagring ignorerast */ }

  try {
    const rawBbox = storage.getItem('ao_bbox_cache_v1');
    if (rawBbox) {
      const parsed = JSON.parse(rawBbox);
      const entries = Array.isArray(parsed) ? parsed : Object.values(parsed || {});
      for (const entry of entries) {
        const list = Array.isArray(entry?.sites) ? entry.sites : (Array.isArray(entry) ? entry : []);
        for (const s of list) {
          if (s && typeof s === 'object') {
            bboxSites.push({ ...s, _kiSource: 'cached' });
          }
        }
      }
    }
  } catch { /* ignorer */ }

  return { privateSites, bboxSites };
}

/**
 * Samla og dedupliser alle lokalt kjende lokalitetar frå:
 *  - fortløpande nedlasta lokalitetar i minne og bbox-cache
 *  - brukaren sine eigne private lokalitetar
 *  - offline-bufra lokalitetar i IndexedDB (både område og opportunistisk cache)
 */
export function collectLocalLocations({
  liveSites = [],
  privateSites = [],
  bboxSites = [],
  offlineSites = [],
  currentPosition = null,
} = {}) {
  const byKey = new Map();

  const mergeIn = (list, defaultSource) => {
    if (!Array.isArray(list)) return;
    for (const raw of list) {
      const entry = normalizeLocationEntry(raw, defaultSource);
      if (!entry) continue;
      const key = entry.id ? `id:${entry.id}` : `name:${normalizeText(entry.name)}`;
      const existing = byKey.get(key);
      if (!existing) {
        byKey.set(key, entry);
      } else {
        byKey.set(key, {
          ...existing,
          id: existing.id || entry.id,
          name: existing.name || entry.name,
          lat: existing.lat ?? entry.lat,
          lon: existing.lon ?? entry.lon,
          acc: existing.acc ?? entry.acc,
          isMine: existing.isMine || entry.isMine,
          isPrivate: existing.isMine || entry.isMine ? true : (existing.isPrivate || entry.isPrivate),
          isSuper: existing.isSuper || entry.isSuper,
          polygon: existing.polygon || entry.polygon,
          municipality: existing.municipality || entry.municipality,
          county: existing.county || entry.county,
          source: existing.isMine || entry.isMine ? 'private' : existing.source,
        });
      }
    }
  };

  // Eigne private først slik at isMine alltid vert bevart sjølv om same ID ligg i bbox/offline
  mergeIn(privateSites, 'private');
  mergeIn(liveSites, 'live');
  mergeIn(bboxSites, 'cached');
  mergeIn(offlineSites, 'offline');

  const posLat = Number(currentPosition?.lat);
  const posLon = Number(currentPosition?.lon);
  const hasPos = Number.isFinite(posLat) && Number.isFinite(posLon) && !currentPosition?.isFallback;

  const result = Array.from(byKey.values()).map((loc) => {
    if (hasPos && loc.lat != null && loc.lon != null) {
      return { ...loc, distanceKm: haversineKm(posLat, posLon, loc.lat, loc.lon) };
    }
    return loc;
  });

  result.sort((a, b) => {
    const da = a.distanceKm ?? Infinity;
    const db = b.distanceKm ?? Infinity;
    if (da !== db) return da - db;
    return a.name.localeCompare(b.name, 'nb');
  });

  return result;
}

/**
 * Sjekk om ein lokalitet er gyldig for ei gitt artsgruppe etter Artsobservasjoner sine reglar:
 *  - Fuglar ('8'): offentlege lokalitetar, superlokalitetar OG eigne private lokalitetar er tillatne
 *    (andre sine private berre dersom allowOthersPrivate er aktivert).
 *  - Alle andre 9 artsgrupper: krev brukaren sin eigen private lokalitet (isMine === true).
 */
export function isLocationAllowedForGroup(loc, groupId, { allowOthersPrivate = false } = {}) {
  if (!loc) return false;
  const gid = String(groupId || '8').trim();
  if (gid === '8') {
    if (!loc.isPrivate) return true;
    if (loc.isMine) return true;
    return Boolean(allowOthersPrivate);
  }
  // Alle ikkje-fugl-grupper krev eigen privat lokalitet hjå Artsobservasjoner
  return Boolean(loc.isMine);
}

function summarizeLocationCandidate(loc) {
  return {
    id: loc.id,
    name: loc.name,
    isPrivate: Boolean(loc.isPrivate),
    isMine: Boolean(loc.isMine),
    isSuper: Boolean(loc.isSuper),
    source: loc.source || 'cached',
    municipality: loc.municipality || undefined,
    distanceKm: Number.isFinite(loc.distanceKm) ? Math.round(loc.distanceKm * 10) / 10 : undefined,
  };
}

function scoreNameMatch(queryNorm, candidateNorm) {
  if (!queryNorm || !candidateNorm) return 0;
  if (candidateNorm === queryNorm) return 1.0;
  if (candidateNorm.startsWith(queryNorm)) return 0.9;
  const words = candidateNorm.split(/[\s,/\-()]+/).filter(Boolean);
  if (words.includes(queryNorm)) return 0.86;
  if (words.some((w) => w.startsWith(queryNorm))) return 0.82;
  if (candidateNorm.includes(queryNorm)) return 0.75;
  if (queryNorm.length >= 5 && queryNorm.includes(candidateNorm) && candidateNorm.length >= 4) return 0.72;
  if (queryNorm.length >= 4) {
    const maxDist = queryNorm.length >= 7 ? 2 : 1;
    const dist = levenshtein(queryNorm, candidateNorm);
    if (dist <= maxDist) return 0.78 - dist * 0.08;
    for (const w of words) {
      if (w.length >= 4 && levenshtein(queryNorm, w) <= maxDist) {
        return 0.72;
      }
    }
  }
  return 0;
}

/**
 * Valider lokalitet frå djup lenkje mot alle lokalt kjende lokalitetar og reglane for artsgruppa.
 */
export function validateLocationForGroup({
  locationQuery = '',
  siteId = '',
  groupId = '8',
  localLocations = [],
  currentSelectedLocation = null,
  allowOthersPrivate = false,
} = {}) {
  const gid = String(groupId || '8').trim();
  const groupMeta = getSpeciesGroupMeta(gid) || KI_SPECIES_GROUPS[0];
  const allowedLocations = localLocations.filter((l) => isLocationAllowedForGroup(l, gid, { allowOthersPrivate }));

  // 1. Dersom korkje lokalitetsnamn eller siteId er oppgitt i lenkja
  if (!locationQuery && !siteId) {
    if (currentSelectedLocation) {
      const normalizedCurrent = normalizeLocationEntry(currentSelectedLocation, 'current');
      if (normalizedCurrent && isLocationAllowedForGroup(normalizedCurrent, gid, { allowOthersPrivate })) {
        return {
          ok: true,
          location: normalizedCurrent,
          usedCurrentLocation: true,
          candidates: [],
        };
      }
      if (normalizedCurrent && gid !== '8' && !normalizedCurrent.isMine) {
        return {
          ok: false,
          errorCode: KI_ERROR_CODES.LOCATION_REQUIRES_PRIVATE_SITE,
          matchedDisallowed: normalizedCurrent,
          candidates: allowedLocations.slice(0, 6).map(summarizeLocationCandidate),
          rawCandidates: allowedLocations.slice(0, 6),
        };
      }
    }
    return {
      ok: false,
      errorCode: KI_ERROR_CODES.MISSING_REQUIRED_FIELDS,
      missingField: 'location',
      candidates: allowedLocations.slice(0, 6).map(summarizeLocationCandidate),
      rawCandidates: allowedLocations.slice(0, 6),
    };
  }

  // 2. Oppslag på eksakt siteId først
  if (siteId) {
    const idStr = String(siteId).trim();
    const byId = localLocations.find((l) => l.id && String(l.id) === idStr);
    if (byId) {
      if (isLocationAllowedForGroup(byId, gid, { allowOthersPrivate })) {
        return { ok: true, location: byId, usedCurrentLocation: false, candidates: [] };
      }
      return {
        ok: false,
        errorCode: KI_ERROR_CODES.LOCATION_REQUIRES_PRIVATE_SITE,
        matchedDisallowed: byId,
        candidates: allowedLocations.slice(0, 6).map(summarizeLocationCandidate),
        rawCandidates: allowedLocations.slice(0, 6),
      };
    }
  }

  // 3. Namnematching mot lokale lokalitetar
  const qNorm = normalizeText(locationQuery);
  if (!qNorm) {
    return {
      ok: false,
      errorCode: KI_ERROR_CODES.LOCATION_NOT_FOUND,
      query: siteId || locationQuery,
      candidates: allowedLocations.slice(0, 6).map(summarizeLocationCandidate),
      rawCandidates: allowedLocations.slice(0, 6),
    };
  }

  // Eksakt treff først
  const exactAllowed = allowedLocations.filter((l) => normalizeText(l.name) === qNorm);
  if (exactAllowed.length === 1) {
    return { ok: true, location: exactAllowed[0], usedCurrentLocation: false, candidates: [] };
  }
  if (exactAllowed.length > 1) {
    return {
      ok: false,
      errorCode: KI_ERROR_CODES.LOCATION_AMBIGUOUS,
      query: locationQuery,
      candidates: exactAllowed.slice(0, 6).map(summarizeLocationCandidate),
      rawCandidates: exactAllowed.slice(0, 6),
    };
  }

  // Eksakt treff på ein ikkje-tillaten lokalitet (t.d. offentleg lokalitet for pattedyr/karplantar)
  const exactDisallowed = localLocations.filter(
    (l) => normalizeText(l.name) === qNorm && !isLocationAllowedForGroup(l, gid, { allowOthersPrivate }),
  );
  if (exactDisallowed.length > 0 && groupMeta.requiresPrivateSite) {
    return {
      ok: false,
      errorCode: KI_ERROR_CODES.LOCATION_REQUIRES_PRIVATE_SITE,
      query: locationQuery,
      matchedDisallowed: exactDisallowed[0],
      candidates: allowedLocations.slice(0, 6).map(summarizeLocationCandidate),
      rawCandidates: allowedLocations.slice(0, 6),
    };
  }

  // Poengsett deltreff og fuzzy-treff
  const scoredAllowed = allowedLocations
    .map((loc) => ({ loc, score: scoreNameMatch(qNorm, normalizeText(loc.name)) }))
    .filter((item) => item.score >= 0.68)
    .sort((a, b) => b.score - a.score || (a.loc.distanceKm ?? Infinity) - (b.loc.distanceKm ?? Infinity));

  if (scoredAllowed.length === 1 && scoredAllowed[0].score >= 0.85) {
    return { ok: true, location: scoredAllowed[0].loc, usedCurrentLocation: false, candidates: [] };
  }
  if (scoredAllowed.length >= 1) {
    // Fleire moglege lokalitetar eller usikkert fuzzy-treff -> tvetydig
    if (scoredAllowed.length === 1 && scoredAllowed[0].score < 0.85) {
      return {
        ok: false,
        errorCode: KI_ERROR_CODES.LOCATION_AMBIGUOUS,
        query: locationQuery,
        candidates: scoredAllowed.slice(0, 6).map((x) => summarizeLocationCandidate(x.loc)),
        rawCandidates: scoredAllowed.slice(0, 6).map((x) => x.loc),
      };
    }
    const top = scoredAllowed[0];
    const second = scoredAllowed[1];
    if (top.score >= 0.9 && second && top.score - second.score >= 0.14) {
      return { ok: true, location: top.loc, usedCurrentLocation: false, candidates: [] };
    }
    return {
      ok: false,
      errorCode: KI_ERROR_CODES.LOCATION_AMBIGUOUS,
      query: locationQuery,
      candidates: scoredAllowed.slice(0, 6).map((x) => summarizeLocationCandidate(x.loc)),
      rawCandidates: scoredAllowed.slice(0, 6).map((x) => x.loc),
    };
  }

  // Sjekk om søket trefte ein offentleg lokalitet når artsgruppa krev privat lokalitet
  if (groupMeta.requiresPrivateSite) {
    const disallowedHits = localLocations
      .filter((l) => !isLocationAllowedForGroup(l, gid, { allowOthersPrivate }))
      .map((loc) => ({ loc, score: scoreNameMatch(qNorm, normalizeText(loc.name)) }))
      .filter((item) => item.score >= 0.82)
      .sort((a, b) => b.score - a.score);
    if (disallowedHits.length > 0) {
      return {
        ok: false,
        errorCode: KI_ERROR_CODES.LOCATION_REQUIRES_PRIVATE_SITE,
        query: locationQuery,
        matchedDisallowed: disallowedHits[0].loc,
        candidates: allowedLocations.slice(0, 6).map(summarizeLocationCandidate),
        rawCandidates: allowedLocations.slice(0, 6),
      };
    }
  }

  return {
    ok: false,
    errorCode: KI_ERROR_CODES.LOCATION_NOT_FOUND,
    query: locationQuery,
    candidates: allowedLocations.slice(0, 6).map(summarizeLocationCandidate),
    rawCandidates: allowedLocations.slice(0, 6),
  };
}

function normalizeSpeciesRecord(sp, groupId) {
  if (!sp || typeof sp !== 'object') return null;
  const taxonName = clampString(sp.taxonName || sp.nameNob || sp.norwegian || sp.name || '', 160);
  const scientificName = clampString(sp.scientificName || sp.latin || '', 160);
  const nynorsk = clampString(sp.nynorsk || sp.nameNno || '', 160);
  const taxonId = sp.taxonId != null && sp.taxonId !== '' ? Number(sp.taxonId) : (sp.id != null && sp.id !== '' ? Number(sp.id) : null);
  if (!taxonName && !scientificName) return null;
  return {
    taxonId: Number.isFinite(taxonId) ? taxonId : null,
    taxonName: taxonName || scientificName,
    scientificName,
    nynorsk,
    speciesGroupId: String(sp.speciesGroupId || groupId || '8'),
    raw: sp,
  };
}

/**
 * Finn art i ei lokal artsliste (støttar bokmål, nynorsk, vitskapleg namn og taxonId).
 */
export function matchSpeciesInList(speciesQuery, taxonId, list, groupId = '8') {
  const normalizedList = (Array.isArray(list) ? list : [])
    .map((sp) => normalizeSpeciesRecord(sp, groupId))
    .filter(Boolean);

  if (taxonId) {
    const tidNum = Number(taxonId);
    const hit = normalizedList.find((sp) => sp.taxonId != null && sp.taxonId === tidNum);
    if (hit) return { ok: true, species: hit, candidates: [] };
  }

  const qNorm = normalizeText(speciesQuery);
  if (!qNorm) {
    return { ok: false, errorCode: KI_ERROR_CODES.MISSING_REQUIRED_FIELDS, missingField: 'species', candidates: [] };
  }

  // 1. Eksakt treff på bokmål, nynorsk eller vitskapleg namn
  const exact = normalizedList.filter((sp) =>
    normalizeText(sp.taxonName) === qNorm ||
    (sp.nynorsk && normalizeText(sp.nynorsk) === qNorm) ||
    (sp.scientificName && normalizeText(sp.scientificName) === qNorm)
  );
  if (exact.length === 1) {
    return { ok: true, species: exact[0], candidates: [] };
  }
  if (exact.length > 1) {
    return { ok: false, errorCode: KI_ERROR_CODES.SPECIES_AMBIGUOUS, candidates: exact.slice(0, 6) };
  }

  // 2. Poengsett prefiks- og fuzzy-treff
  const scored = normalizedList
    .map((sp) => {
      const s1 = scoreNameMatch(qNorm, normalizeText(sp.taxonName));
      const s2 = sp.nynorsk ? scoreNameMatch(qNorm, normalizeText(sp.nynorsk)) : 0;
      const s3 = sp.scientificName ? scoreNameMatch(qNorm, normalizeText(sp.scientificName)) : 0;
      return { sp, score: Math.max(s1, s2, s3) };
    })
    .filter((item) => item.score >= 0.72)
    .sort((a, b) => b.score - a.score || a.sp.taxonName.localeCompare(b.sp.taxonName, 'nb'));

  if (scored.length === 0) {
    return { ok: false, errorCode: KI_ERROR_CODES.SPECIES_NOT_FOUND, candidates: [] };
  }
  if (scored.length === 1 && scored[0].score >= 0.85) {
    return { ok: true, species: scored[0].sp, candidates: [] };
  }
  if (scored.length >= 2 && scored[0].score >= 0.9 && scored[0].score - scored[1].score >= 0.14) {
    return { ok: true, species: scored[0].sp, candidates: [] };
  }
  return {
    ok: false,
    errorCode: KI_ERROR_CODES.SPECIES_AMBIGUOUS,
    candidates: scored.slice(0, 6).map((x) => x.sp),
  };
}

// Vanlege tale- og assistent-synonym for AO-felt per artsgruppe
const ACTIVITY_VOICE_ALIASES_BY_GROUP = {
  '8': {
    syngende: '19',
    syngjande: '19',
    synger: '19',
    syng: '19',
    sang: '19',
    song: '19',
    spill: '19',
    spel: '19',
    'sang/spill': '19',
    'song/spel': '19',
    hørt: '27',
    høyrt: '27',
    lokkelyd: '27',
    lyd: '27',
    overflygende: '24',
    overflyvende: '24',
    overflygande: '24',
    flygende: '24',
    flygande: '24',
    rastende: '22',
    rastande: '22',
    stasjonær: '23',
    næringssøkende: '25',
    næringssøkjande: '25',
    spiser: '25',
    etande: '25',
    foring: '122',
    fôring: '122',
    'ved foring': '122',
    'ved fôring': '122',
    trekkende: '32',
    trekkjande: '32',
    trekk: '32',
    død: '41',
    daud: '41',
    'funnet død': '41',
    'funne daud': '41',
    trafikkdrept: '72',
    trafikkdrepen: '72',
    rugende: '4',
    rugande: '4',
    reirbygging: '12',
    reirbyggjande: '12',
  },
  default: {
    stasjonær: '23',
    næringssøkende: '25',
    næringssøkjande: '25',
    hvilende: '86',
    kvilande: '86',
    svømmende: '57',
    svømmande: '57',
    syngende: '52',
    syngjande: '52',
    sang: '52',
    song: '52',
    død: '124',
    daud: '124',
    'funnet død': '124',
    'funne daud': '124',
    trafikkdrept: '72',
    trafikkdrepen: '72',
    spor: '42',
    'ferske spor': '42',
    møkk: '44',
    'fersk møkk': '44',
  },
};

const STAGE_VOICE_ALIASES = {
  voksen: ['Adult', 'Voksen', 'Imago'],
  vaksen: ['Adult', 'Voksen', 'Imago'],
  adult: ['Adult', 'Voksen'],
  ad: ['Adult', 'Voksen'],
  unge: ['Pulli', 'Årsunge', 'Unger'],
  unger: ['Pulli', 'Årsunge', 'Unger'],
  årsunge: ['Årsunge', '1K'],
  fjorårsunge: ['Fjorårsunge', '2K'],
  subadult: ['Subadult', '2K'],
  juvenil: ['1K', 'Årsunge', 'Juvenil'],
  blomstrende: ['Blomstring'],
  blomstrande: ['Blomstring'],
  blomster: ['Blomstring'],
  'i blomst': ['Blomstring'],
  knopp: ['Blomsterknopper', 'Knoppskyting'],
  frukt: ['I frukt'],
  fruktkropp: ['Fruktlegeme', 'I frukt'],
  larve: ['Larve'],
  puppe: ['Puppe'],
  egg: ['Egg'],
};

const GENDER_VOICE_ALIASES = {
  hann: 'Hann',
  han: 'Hann',
  male: 'Hann',
  m: 'Hann',
  hunn: 'Hunn',
  hun: 'Hunn',
  ho: 'Hunn',
  female: 'Hunn',
  f: 'Hunn',
  hunnfarget: 'Hunnfarget',
  hofarga: 'Hunnfarget',
  'i par': 'I par',
  par: 'I par',
  pair: 'I par',
  tvekjønnet: 'Tvekjønnet',
  tvekjønna: 'Tvekjønnet',
  arbeider: 'Arbeider',
  arbeidar: 'Arbeider',
};

function matchOptionFromList(rawInput, options, {
  toBokmal = (s) => s,
  toNynorsk = (s) => s,
  valueAliases = null,
  labelAliases = null,
  allowSubstring = true,
} = {}) {
  const trimmed = clampString(rawInput, 120);
  if (!trimmed) return { ok: true, empty: true, option: null };
  if (!Array.isArray(options) || options.length === 0) {
    return { ok: false, unsupported: true };
  }

  const norm = normalizeText(trimmed);
  if (norm === 'ikke oppgitt' || norm === 'ikkje oppgitt' || norm === 'ingen' || norm === 'none') {
    return { ok: true, empty: true, option: null };
  }

  // 1. Eksakt AO value-ID
  const byValue = options.find((o) => String(o.value) === trimmed);
  if (byValue) return { ok: true, option: byValue };

  // 2. Alias som peikar direkte på AO value
  if (valueAliases && valueAliases[norm]) {
    const aliasedVal = valueAliases[norm];
    const hit = options.find((o) => String(o.value) === String(aliasedVal));
    if (hit) return { ok: true, option: hit };
  }

  // 3. Eksakt kanonisk bokmål eller nynorsk visningsnamn
  const bokmalNorm = normalizeText(toBokmal(trimmed));
  const exact = options.find((o) => {
    const lblNorm = normalizeText(o.label);
    const nnNorm = normalizeText(toNynorsk(o.label));
    return lblNorm === norm || lblNorm === bokmalNorm || nnNorm === norm;
  });
  if (exact) return { ok: true, option: exact };

  // 4. Label-alias (t.d. «voksen» -> «Adult» for fugl, «Voksen» for pattedyr)
  if (labelAliases && labelAliases[norm]) {
    const targets = Array.isArray(labelAliases[norm]) ? labelAliases[norm] : [labelAliases[norm]];
    for (const target of targets) {
      const targetNorm = normalizeText(target);
      const hit = options.find((o) => normalizeText(o.label) === targetNorm);
      if (hit) return { ok: true, option: hit };
    }
  }

  // 5. Prefiks / deltreff
  if (allowSubstring && norm.length >= 3) {
    const matches = options.filter((o) => {
      const lblNorm = normalizeText(o.label);
      const nnNorm = normalizeText(toNynorsk(o.label));
      return lblNorm.includes(norm) || nnNorm.includes(norm);
    });
    if (matches.length === 1) return { ok: true, option: matches[0] };
    if (matches.length > 1) {
      return {
        ok: false,
        ambiguous: true,
        candidates: matches.slice(0, 6).map((o) => ({ value: o.value, label: o.label })),
      };
    }
  }

  return {
    ok: false,
    invalid: true,
    candidates: options.slice(0, 8).map((o) => ({ value: o.value, label: o.label })),
  };
}

function validateDateAndTime(dateStr, timeStr, timeToStr, now = new Date()) {
  const issues = [];
  let cleanDate = '';
  let cleanTime = '';
  let cleanTimeTo = '';

  if (dateStr) {
    const m = String(dateStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) {
      issues.push({ field: 'date', code: KI_ERROR_CODES.INVALID_DATETIME, raw: dateStr });
    } else {
      const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
      if (d.getFullYear() !== Number(m[1]) || d.getMonth() !== Number(m[2]) - 1 || d.getDate() !== Number(m[3])) {
        issues.push({ field: 'date', code: KI_ERROR_CODES.INVALID_DATETIME, raw: dateStr });
      } else {
        cleanDate = `${m[1]}-${m[2]}-${m[3]}`;
      }
    }
  }

  const parseClock = (raw, fieldName) => {
    if (!raw) return '';
    const m = String(raw).trim().match(/^(\d{1,2})[:.](\d{2})$/);
    if (!m) {
      issues.push({ field: fieldName, code: KI_ERROR_CODES.INVALID_DATETIME, raw });
      return '';
    }
    const hh = Number(m[1]);
    const mm = Number(m[2]);
    if (hh < 0 || hh > 23 || mm < 0 || mm > 59) {
      issues.push({ field: fieldName, code: KI_ERROR_CODES.INVALID_DATETIME, raw });
      return '';
    }
    return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  };

  cleanTime = parseClock(timeStr, 'time');
  cleanTimeTo = parseClock(timeToStr, 'timeTo');

  if (cleanTime && cleanTimeTo && cleanTimeTo < cleanTime) {
    issues.push({ field: 'timeTo', code: KI_ERROR_CODES.INVALID_DATETIME, raw: timeToStr });
  }

  // Sjekk mot framtidig tidspunkt (AO underkjenner framtidige funn)
  if (cleanDate && issues.length === 0) {
    const effectiveTime = cleanTime || '00:00';
    const [y, mo, da] = cleanDate.split('-').map(Number);
    const [hh, mm] = effectiveTime.split(':').map(Number);
    const checkDate = new Date(y, mo - 1, da, hh, mm, 0);
    if (checkDate.getTime() > now.getTime() + 60 * 1000) {
      issues.push({ field: 'date', code: KI_ERROR_CODES.INVALID_DATETIME, raw: `${cleanDate} ${effectiveTime}` });
    }
  }

  return {
    ok: issues.length === 0,
    date: cleanDate,
    time: cleanTime,
    timeTo: cleanTimeTo,
    issues,
  };
}

/**
 * Full lokal validering av eit parsed KI-utkast mot:
 *  - alle 10 artsgrupper og Artsobservasjoner sine feltkrav per artsgruppe
 *  - lokale artslister (offline JSON per artsgruppe)
 *  - lokale lokalitetar (fortløpande nedlasta, eigne private og IndexedDB offline)
 *
 * @param {object} draft - Resultat frå parseKiImportUrl()
 * @param {object} ctx - Kontekst med lokale data og hjelpefunksjonar
 * @returns {Promise<object>} Strukturert valideringsresultat
 */
export async function validateKiImportDraft(draft, ctx = {}) {
  const {
    activeGroupId = '8',
    localLocations = [],
    currentSelectedLocation = null,
    allowOthersPrivate = false,
    loadGroupSpecies,
    loadGroupLists,
    now = new Date(),
  } = ctx;

  const missingFields = [];
  const ambiguousFields = [];
  const invalidFields = [];
  const candidates = {};
  const rawCandidates = {};
  const codes = [];

  const pushCode = (code) => {
    if (code && !codes.includes(code)) codes.push(code);
  };

  // 1. Løys artsgruppe
  const groupRes = resolveSpeciesGroupInput(draft?.group);
  if (!groupRes.ok) {
    pushCode(KI_ERROR_CODES.INVALID_GROUP);
    invalidFields.push({
      field: 'group',
      code: KI_ERROR_CODES.INVALID_GROUP,
      raw: draft?.group || '',
      allowed: KI_SPECIES_GROUPS.map((g) => ({ id: g.id, nameNb: g.nameNb, nameNn: g.nameNn })),
    });
    candidates.groups = KI_SPECIES_GROUPS.map((g) => ({ id: g.id, name: g.nameNb, nameNn: g.nameNn }));
  }

  let resolvedGroupId = groupRes.groupId || String(activeGroupId || '8');
  let resolvedSpecies = null;

  // 2. Valider art (og utlei artsgruppe på tvers av alle 10 grupper om gruppe ikkje var oppgitt)
  if (!draft?.species && !draft?.taxonId) {
    missingFields.push('species');
    pushCode(KI_ERROR_CODES.MISSING_REQUIRED_FIELDS);
  } else if (groupRes.ok && typeof loadGroupSpecies === 'function') {
    if (groupRes.specified) {
      const list = await Promise.resolve(loadGroupSpecies(resolvedGroupId)).catch(() => []);
      const spRes = matchSpeciesInList(draft.species, draft.taxonId, list, resolvedGroupId);
      if (spRes.ok) {
        resolvedSpecies = spRes.species;
      } else {
        pushCode(spRes.errorCode);
        if (spRes.errorCode === KI_ERROR_CODES.SPECIES_AMBIGUOUS) {
          ambiguousFields.push('species');
          candidates.species = spRes.candidates.map((s) => ({
            taxonId: s.taxonId,
            name: s.taxonName,
            nynorsk: s.nynorsk || undefined,
            scientificName: s.scientificName || undefined,
            groupId: resolvedGroupId,
          }));
          rawCandidates.species = spRes.candidates;
        } else {
          invalidFields.push({ field: 'species', code: spRes.errorCode, raw: draft.species || draft.taxonId });
        }
      }
    } else {
      // Artsgruppe ikkje oppgitt: prøv aktiv gruppe først, deretter alle 10 grupper
      const activeList = await Promise.resolve(loadGroupSpecies(resolvedGroupId)).catch(() => []);
      const activeHit = matchSpeciesInList(draft.species, draft.taxonId, activeList, resolvedGroupId);
      if (activeHit.ok) {
        resolvedSpecies = activeHit.species;
      } else {
        const crossExact = [];
        const crossAmbiguous = [];
        for (const g of KI_SPECIES_GROUPS) {
          if (g.id === resolvedGroupId) continue;
          const gList = await Promise.resolve(loadGroupSpecies(g.id)).catch(() => []);
          const hit = matchSpeciesInList(draft.species, draft.taxonId, gList, g.id);
          if (hit.ok) {
            crossExact.push({ groupId: g.id, species: hit.species });
          } else if (hit.errorCode === KI_ERROR_CODES.SPECIES_AMBIGUOUS && hit.candidates.length) {
            for (const c of hit.candidates) crossAmbiguous.push({ ...c, speciesGroupId: g.id });
          }
        }
        if (crossExact.length === 1) {
          resolvedGroupId = crossExact[0].groupId;
          resolvedSpecies = crossExact[0].species;
        } else if (crossExact.length > 1) {
          pushCode(KI_ERROR_CODES.SPECIES_AMBIGUOUS);
          ambiguousFields.push('species');
          const cands = crossExact.map((x) => x.species);
          candidates.species = cands.map((s) => ({
            taxonId: s.taxonId,
            name: s.taxonName,
            nynorsk: s.nynorsk || undefined,
            scientificName: s.scientificName || undefined,
            groupId: s.speciesGroupId,
          }));
          rawCandidates.species = cands;
        } else {
          const allAmbig = [...(activeHit.candidates || []), ...crossAmbiguous].slice(0, 6);
          if (allAmbig.length > 0) {
            pushCode(KI_ERROR_CODES.SPECIES_AMBIGUOUS);
            ambiguousFields.push('species');
            candidates.species = allAmbig.map((s) => ({
              taxonId: s.taxonId,
              name: s.taxonName,
              nynorsk: s.nynorsk || undefined,
              scientificName: s.scientificName || undefined,
              groupId: s.speciesGroupId,
            }));
            rawCandidates.species = allAmbig;
          } else {
            pushCode(KI_ERROR_CODES.SPECIES_NOT_FOUND);
            invalidFields.push({ field: 'species', code: KI_ERROR_CODES.SPECIES_NOT_FOUND, raw: draft.species || draft.taxonId });
          }
        }
      }
    }
  }

  const groupMeta = getSpeciesGroupMeta(resolvedGroupId) || KI_SPECIES_GROUPS[0];

  // 3. Valider lokalitet mot lokale lokalitetar og artsgruppa sine reglar
  const locRes = validateLocationForGroup({
    locationQuery: draft?.location || '',
    siteId: draft?.siteId || '',
    groupId: resolvedGroupId,
    localLocations,
    currentSelectedLocation,
    allowOthersPrivate,
  });

  let resolvedLocation = null;
  let usedCurrentLocation = false;
  let matchedDisallowedLocation = null;
  if (locRes.ok) {
    resolvedLocation = locRes.location;
    usedCurrentLocation = Boolean(locRes.usedCurrentLocation);
  } else {
    pushCode(locRes.errorCode);
    if (locRes.errorCode === KI_ERROR_CODES.MISSING_REQUIRED_FIELDS) {
      missingFields.push('location');
    } else if (locRes.errorCode === KI_ERROR_CODES.LOCATION_AMBIGUOUS) {
      ambiguousFields.push('location');
    } else {
      invalidFields.push({
        field: 'location',
        code: locRes.errorCode,
        raw: draft?.location || draft?.siteId || '',
        matchedDisallowed: locRes.matchedDisallowed ? summarizeLocationCandidate(locRes.matchedDisallowed) : undefined,
      });
    }
    if (locRes.matchedDisallowed) {
      matchedDisallowedLocation = locRes.matchedDisallowed;
    }
    if (Array.isArray(locRes.candidates) && locRes.candidates.length > 0) {
      candidates.locations = locRes.candidates;
      rawCandidates.locations = locRes.rawCandidates || [];
    }
  }

  // 4. Last artsgruppa sine offisielle AO-feltlister (aktivitet, alder/livsstadium, kjønn, eining, metode)
  let groupLists;
  if (typeof loadGroupLists === 'function') {
    const rawLists = await Promise.resolve(loadGroupLists(resolvedGroupId)).catch(() => null);
    groupLists = normaliserArtsgruppeLister(resolvedGroupId, rawLists);
  } else {
    groupLists = normaliserArtsgruppeLister(resolvedGroupId, resolvedGroupId === '8' ? FUGL_STANDARD_LISTER : {});
  }

  // 4a. Aktivitet
  let resolvedActivity = null;
  if (draft?.activity) {
    const aliases = ACTIVITY_VOICE_ALIASES_BY_GROUP[resolvedGroupId] || ACTIVITY_VOICE_ALIASES_BY_GROUP.default;
    const actRes = matchOptionFromList(draft.activity, groupLists.activities, {
      toBokmal: activityBokmalName,
      toNynorsk: (l) => activityDisplayName(l, 'nn'),
      valueAliases: aliases,
      allowSubstring: true,
    });
    if (actRes.ok) {
      resolvedActivity = actRes.option || null;
    } else if (actRes.unsupported) {
      pushCode(KI_ERROR_CODES.FIELD_NOT_SUPPORTED_FOR_GROUP);
      invalidFields.push({ field: 'activity', code: KI_ERROR_CODES.FIELD_NOT_SUPPORTED_FOR_GROUP, raw: draft.activity });
    } else if (actRes.ambiguous) {
      pushCode(KI_ERROR_CODES.AMBIGUOUS_ACTIVITY);
      ambiguousFields.push('activity');
      candidates.activities = actRes.candidates;
    } else {
      pushCode(KI_ERROR_CODES.INVALID_ACTIVITY);
      invalidFields.push({ field: 'activity', code: KI_ERROR_CODES.INVALID_ACTIVITY, raw: draft.activity });
      candidates.activities = actRes.candidates;
    }
  }

  // 4b. Alder / livsstadium
  let resolvedStage = null;
  if (draft?.stage) {
    const stgRes = matchOptionFromList(draft.stage, groupLists.stages, {
      toBokmal: ageBokmalName,
      toNynorsk: (l) => ageDisplayName(l, 'nn'),
      labelAliases: STAGE_VOICE_ALIASES,
      allowSubstring: true,
    });
    if (stgRes.ok) {
      resolvedStage = stgRes.option || null;
    } else if (stgRes.unsupported) {
      pushCode(KI_ERROR_CODES.FIELD_NOT_SUPPORTED_FOR_GROUP);
      invalidFields.push({ field: 'stage', code: KI_ERROR_CODES.FIELD_NOT_SUPPORTED_FOR_GROUP, raw: draft.stage });
    } else if (stgRes.ambiguous) {
      pushCode(KI_ERROR_CODES.AMBIGUOUS_STAGE);
      ambiguousFields.push('stage');
      candidates.stages = stgRes.candidates;
    } else {
      pushCode(KI_ERROR_CODES.INVALID_STAGE);
      invalidFields.push({ field: 'stage', code: KI_ERROR_CODES.INVALID_STAGE, raw: draft.stage });
      candidates.stages = stgRes.candidates;
    }
  }

  // 4c. Kjønn
  let resolvedGender = null;
  if (draft?.gender) {
    const genRes = matchOptionFromList(draft.gender, groupLists.genders, {
      toBokmal: genderBokmalName,
      toNynorsk: (l) => genderDisplayName(l, 'nn'),
      labelAliases: GENDER_VOICE_ALIASES,
      allowSubstring: false,
    });
    if (genRes.ok) {
      resolvedGender = genRes.option || null;
    } else if (genRes.unsupported) {
      pushCode(KI_ERROR_CODES.FIELD_NOT_SUPPORTED_FOR_GROUP);
      invalidFields.push({ field: 'gender', code: KI_ERROR_CODES.FIELD_NOT_SUPPORTED_FOR_GROUP, raw: draft.gender });
    } else {
      pushCode(KI_ERROR_CODES.INVALID_GENDER);
      invalidFields.push({ field: 'gender', code: KI_ERROR_CODES.INVALID_GENDER, raw: draft.gender });
      candidates.genders = genRes.candidates;
    }
  }

  // 4d. Eining (for artsgrupper med eining i AO)
  let resolvedUnit = null;
  if (draft?.unit) {
    const unitRes = matchOptionFromList(draft.unit, groupLists.units, {
      toBokmal: unitBokmalName,
      toNynorsk: (l) => unitDisplayName(l, 'nn'),
      allowSubstring: true,
    });
    if (unitRes.ok) {
      resolvedUnit = unitRes.option || null;
    } else if (unitRes.unsupported) {
      pushCode(KI_ERROR_CODES.FIELD_NOT_SUPPORTED_FOR_GROUP);
      invalidFields.push({ field: 'unit', code: KI_ERROR_CODES.FIELD_NOT_SUPPORTED_FOR_GROUP, raw: draft.unit });
    } else {
      pushCode(KI_ERROR_CODES.INVALID_UNIT);
      invalidFields.push({ field: 'unit', code: KI_ERROR_CODES.INVALID_UNIT, raw: draft.unit });
      candidates.units = unitRes.candidates;
    }
  }

  // 4e. Funnmåte / metode (for artsgrupper med metode i AO)
  let resolvedMethod = null;
  if (draft?.discoveryMethod) {
    const metRes = matchOptionFromList(draft.discoveryMethod, groupLists.discoveryMethods, {
      toBokmal: discoveryMethodBokmalName,
      toNynorsk: (l) => discoveryMethodDisplayName(l, 'nn'),
      allowSubstring: true,
    });
    if (metRes.ok) {
      resolvedMethod = metRes.option || null;
    } else if (metRes.unsupported) {
      pushCode(KI_ERROR_CODES.FIELD_NOT_SUPPORTED_FOR_GROUP);
      invalidFields.push({ field: 'discoveryMethod', code: KI_ERROR_CODES.FIELD_NOT_SUPPORTED_FOR_GROUP, raw: draft.discoveryMethod });
    } else {
      pushCode(KI_ERROR_CODES.INVALID_METHOD);
      invalidFields.push({ field: 'discoveryMethod', code: KI_ERROR_CODES.INVALID_METHOD, raw: draft.discoveryMethod });
      candidates.discoveryMethods = metRes.candidates;
    }
  }

  // 5. Antal + «I par» partalsregel
  let resolvedCount = null;
  const unknownCount = Boolean(draft?.unknownCount);
  if (unknownCount) {
    resolvedCount = '';
  } else if (draft?.count !== undefined && draft?.count !== '') {
    const cleaned = String(draft.count).trim().replace(/^ca\.?\s*/i, '');
    const parsedNum = Number(cleaned);
    if (!Number.isInteger(parsedNum) || parsedNum <= 0 || parsedNum > 1000000) {
      pushCode(KI_ERROR_CODES.INVALID_COUNT);
      invalidFields.push({ field: 'count', code: KI_ERROR_CODES.INVALID_COUNT, raw: draft.count });
    } else {
      resolvedCount = parsedNum;
    }
  } else {
    resolvedCount = resolvedGender?.label === 'I par' ? 2 : 1;
  }

  if (resolvedGender?.label === 'I par') {
    if (unknownCount || !Number.isInteger(resolvedCount) || resolvedCount < 2 || resolvedCount % 2 !== 0) {
      pushCode(KI_ERROR_CODES.INVALID_PAIR_COUNT);
      invalidFields.push({ field: 'count', code: KI_ERROR_CODES.INVALID_PAIR_COUNT, raw: String(draft?.count ?? '') });
    }
  }

  // 6. Dato og klokkeslett
  const dtRes = validateDateAndTime(draft?.date || '', draft?.time || '', draft?.timeTo || '', now);
  if (!dtRes.ok) {
    for (const iss of dtRes.issues) {
      pushCode(iss.code);
      invalidFields.push(iss);
    }
  }

  const ok = codes.length === 0;
  let status = 'ok';
  if (!ok) {
    if (missingFields.length > 0 && invalidFields.length === 0 && ambiguousFields.length === 0) {
      status = 'incomplete';
    } else if (ambiguousFields.length > 0 && invalidFields.length === 0) {
      status = 'ambiguous';
    } else {
      status = 'error';
    }
  }

  return {
    ok,
    status,
    primaryCode: ok ? KI_ERROR_CODES.OK : codes[0],
    codes,
    group: {
      id: resolvedGroupId,
      nameNb: groupMeta.nameNb,
      nameNn: groupMeta.nameNn,
      icon: groupMeta.icon,
      requiresPrivateSite: groupMeta.requiresPrivateSite,
    },
    groupLists,
    resolved: {
      groupId: resolvedGroupId,
      species: resolvedSpecies,
      location: resolvedLocation,
      usedCurrentLocation,
      matchedDisallowedLocation,
      activity: resolvedActivity,
      stage: resolvedStage,
      gender: resolvedGender,
      unit: resolvedUnit,
      discoveryMethod: resolvedMethod,
      count: resolvedCount,
      estimated: Boolean(draft?.estimated) || /^ca\.?\s*/i.test(String(draft?.count || '')),
      unknownCount,
      comment: clampString(draft?.comment || '', MAX_COMMENT_LEN),
      privateComment: clampString(draft?.privateComment || '', MAX_COMMENT_LEN),
      date: dtRes.date,
      time: dtRes.time,
      timeTo: dtRes.timeTo,
    },
    missingFields,
    ambiguousFields,
    invalidFields,
    candidates,
    rawCandidates,
    draft,
  };
}

/**
 * Valider retur-URL mot ei streng kviteliste slik at utrygge protokollar
 * (javascript:, data:, file:, blob:, vbscript: osb.) alltid vert blokkerte.
 */
export function validateReturnUrl(rawUrl) {
  const trimmed = clampString(rawUrl, MAX_RETURN_URL_LEN);
  if (!trimmed) {
    return { valid: false, normalizedUrl: '', scheme: '', reason: 'empty' };
  }
  if (/[\u0000-\u001F\u007F]/.test(trimmed)) {
    return { valid: false, normalizedUrl: '', scheme: '', reason: 'control_chars' };
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, normalizedUrl: '', scheme: '', reason: 'malformed' };
  }

  const scheme = String(parsed.protocol || '').toLowerCase();
  if (BLOCKED_RETURN_SCHEMES.has(scheme)) {
    return { valid: false, normalizedUrl: '', scheme, reason: 'blocked_scheme' };
  }

  // Tillat http berre på lokal utviklingsvert
  if (scheme === 'http:') {
    const host = String(parsed.hostname || '').toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1') {
      return { valid: true, normalizedUrl: parsed.toString(), scheme };
    }
    return { valid: false, normalizedUrl: '', scheme, reason: 'insecure_http' };
  }

  if (!ALLOWED_RETURN_SCHEMES.includes(scheme)) {
    return { valid: false, normalizedUrl: '', scheme, reason: 'disallowed_scheme' };
  }

  // For Android intent:// må eventuell browser_fallback_url ikkje innehalda farlege skjema
  if (scheme === 'intent:' && /(?:javascript|data|vbscript|file):/i.test(trimmed)) {
    return { valid: false, normalizedUrl: '', scheme, reason: 'unsafe_intent_payload' };
  }

  return { valid: true, normalizedUrl: parsed.toString(), scheme };
}

/**
 * Lag ei kort, munnleg oppfølgingsspørsmål-setning på nynorsk eller bokmål
 * som KI-assistenten kan lesa opp direkte med stemme til brukaren.
 */
export function buildVoiceFollowupQuestion(validation, lang = 'nn') {
  const nn = lang === 'nn';
  if (!validation || validation.ok) {
    return nn
      ? 'Observasjonen er klar til stadfesting i Kryss.'
      : 'Observasjonen er klar til bekreftelse i Kryss.';
  }

  const code = validation.primaryCode;
  const grpName = nn ? validation.group.nameNn : validation.group.nameNb;
  const cands = validation.candidates || {};

  if (code === KI_ERROR_CODES.LOCATION_REQUIRES_PRIVATE_SITE) {
    const privNames = (cands.locations || []).slice(0, 4).map((l) => l.name);
    if (privNames.length > 0) {
      return nn
        ? `${grpName} må registrerast på ein av dine eigne private lokalitetar. Kva lokalitet vil du bruka, til dømes ${privNames.join(', ')}?`
        : `${grpName} må registreres på en av dine egne private lokaliteter. Hvilken lokalitet vil du bruke, for eksempel ${privNames.join(', ')}?`;
    }
    return nn
      ? `${grpName} krev ein eigen privat lokalitet, men Kryss fann ingen private lokalitetar lagra lokalt. Kva privat lokalitet vil du bruka?`
      : `${grpName} krever en egen privat lokalitet, men Kryss fant ingen private lokaliteter lagret lokalt. Hvilken privat lokalitet vil du bruke?`;
  }

  if (code === KI_ERROR_CODES.LOCATION_AMBIGUOUS) {
    const names = (cands.locations || []).slice(0, 4).map((l) => l.name);
    return nn
      ? `Fleire lokalitetar passar: ${names.join(', ')}. Kva for ein meiner du?`
      : `Flere lokaliteter passer: ${names.join(', ')}. Hvilken mener du?`;
  }

  if (code === KI_ERROR_CODES.LOCATION_NOT_FOUND) {
    const nearby = (cands.locations || []).slice(0, 3).map((l) => l.name);
    const q = validation.draft?.location || '';
    if (nearby.length > 0) {
      return nn
        ? `Kryss fann ikkje lokaliteten «${q}» lokalt. Vil du bruka ein av desse i staden: ${nearby.join(', ')}?`
        : `Kryss fant ikke lokaliteten «${q}» lokalt. Vil du bruke en av disse i stedet: ${nearby.join(', ')}?`;
    }
    return nn
      ? `Kryss fann ikkje lokaliteten «${q}» blant lagra lokalitetar. Kva lokalitet er du på?`
      : `Kryss fant ikke lokaliteten «${q}» blant lagrede lokaliteter. Hvilken lokalitet er du på?`;
  }

  if (code === KI_ERROR_CODES.SPECIES_AMBIGUOUS) {
    const names = (cands.species || []).slice(0, 4).map((s) => (nn && s.nynorsk ? s.nynorsk : s.name));
    return nn
      ? `Fleire artar passar: ${names.join(', ')}. Kva art observerte du?`
      : `Flere arter passer: ${names.join(', ')}. Hvilken art observerte du?`;
  }

  if (code === KI_ERROR_CODES.SPECIES_NOT_FOUND) {
    const q = validation.draft?.species || '';
    return nn
      ? `Kryss fann ikkje arten «${q}» i ${grpName.toLowerCase()}. Kan du gjenta artsnamnet eller oppgi rett artsgruppe?`
      : `Kryss fant ikke arten «${q}» i ${grpName.toLowerCase()}. Kan du gjenta artsnavnet eller oppgi riktig artsgruppe?`;
  }

  if (code === KI_ERROR_CODES.INVALID_GROUP) {
    return nn
      ? `Ukjend artsgruppe «${validation.draft?.group || ''}». Kva artsgruppe gjeld det (til dømes Fuglar, Pattedyr, Karplantar eller Sopp)?`
      : `Ukjent artsgruppe «${validation.draft?.group || ''}». Hvilken artsgruppe gjelder det (for eksempel Fugler, Pattedyr, Karplanter eller Sopp)?`;
  }

  if (code === KI_ERROR_CODES.INVALID_PAIR_COUNT) {
    return nn
      ? '«I par» krev eit partal individ (2, 4, 6 …). Kor mange individ såg du?'
      : '«I par» krever et partall individer (2, 4, 6 …). Hvor mange individer så du?';
  }

  if (code === KI_ERROR_CODES.INVALID_ACTIVITY || code === KI_ERROR_CODES.AMBIGUOUS_ACTIVITY) {
    const opts = (cands.activities || []).slice(0, 4).map((a) => activityDisplayName(a.label, lang));
    return nn
      ? `Ugyldig eller uklår aktivitet for ${grpName.toLowerCase()}. Kva aktivitet vil du bruka${opts.length ? ` (t.d. ${opts.join(', ')})` : ''}?`
      : `Ugyldig eller uklar aktivitet for ${grpName.toLowerCase()}. Hvilken aktivitet vil du bruke${opts.length ? ` (f.eks. ${opts.join(', ')})` : ''}?`;
  }

  if (code === KI_ERROR_CODES.INVALID_STAGE || code === KI_ERROR_CODES.AMBIGUOUS_STAGE) {
    const opts = (cands.stages || []).slice(0, 4).map((s) => ageDisplayName(s.label, lang));
    return nn
      ? `Ugyldig alder eller livsstadium for ${grpName.toLowerCase()}. Kva verdi passar${opts.length ? ` (t.d. ${opts.join(', ')})` : ''}?`
      : `Ugyldig alder eller livsstadium for ${grpName.toLowerCase()}. Hvilken verdi passer${opts.length ? ` (f.eks. ${opts.join(', ')})` : ''}?`;
  }

  if (code === KI_ERROR_CODES.FIELD_NOT_SUPPORTED_FOR_GROUP) {
    const bad = validation.invalidFields.find((f) => f.code === KI_ERROR_CODES.FIELD_NOT_SUPPORTED_FOR_GROUP);
    const fieldName = bad?.field || 'feltet';
    return nn
      ? `${grpName} brukar ikkje feltet ${fieldName} hjå Artsobservasjoner. Vil du senda observasjonen utan dette feltet?`
      : `${grpName} bruker ikke feltet ${fieldName} hos Artsobservasjoner. Vil du sende observasjonen uten dette feltet?`;
  }

  if (code === KI_ERROR_CODES.MISSING_REQUIRED_FIELDS) {
    const missingLabels = (validation.missingFields || []).map((f) => {
      if (f === 'species') return nn ? 'art' : 'art';
      if (f === 'location') return nn ? 'lokalitet' : 'lokalitet';
      return f;
    });
    return nn
      ? `Det manglar ${missingLabels.join(' og ')}. Kan du oppgi dette?`
      : `Det mangler ${missingLabels.join(' og ')}. Kan du oppgi dette?`;
  }

  return nn
    ? 'Noko i registreringa manglar eller er ugyldig. Kan du presisera detaljane?'
    : 'Noe i registreringen mangler eller er ugyldig. Kan du presisere detaljene?';
}

/**
 * Bygg strukturert retur-payload som kan sendast automatisk tilbake til KI-assistenten
 * (via returnUrl / protokoll) eller delast/kopierast som trygg fallback.
 */
export function buildAssistantReturnPayload(validation, {
  statusOverride = null,
  lang = 'nn',
  origin = 'https://kryss.ifix.no',
} = {}) {
  const status = statusOverride || (validation?.ok ? 'ok' : (validation?.status || 'error'));
  const code = statusOverride === 'confirmed'
    ? 'CONFIRMED'
    : statusOverride === 'cancelled'
      ? 'CANCELLED'
      : (validation?.primaryCode || KI_ERROR_CODES.OK);

  const followupQuestion = status === 'confirmed'
    ? (lang === 'nn' ? 'Observasjonen er lagd til i lista i Kryss.' : 'Observasjonen er lagt til i listen i Kryss.')
    : status === 'cancelled'
      ? (lang === 'nn' ? 'Importen vart avbroten av brukaren.' : 'Importen ble avbrutt av brukeren.')
      : buildVoiceFollowupQuestion(validation, lang);

  const payload = {
    app: 'kryss',
    version: 1,
    status,
    code,
    codes: validation?.codes || [],
    group: validation?.group ? {
      id: validation.group.id,
      name: lang === 'nn' ? validation.group.nameNn : validation.group.nameNb,
      requiresPrivateSite: Boolean(validation.group.requiresPrivateSite),
    } : undefined,
    missingFields: validation?.missingFields || [],
    ambiguousFields: validation?.ambiguousFields || [],
    invalidFields: (validation?.invalidFields || []).map((f) => ({
      field: f.field,
      code: f.code,
      raw: f.raw,
    })),
    candidates: validation?.candidates || {},
    followupQuestion,
    retryUrlBase: `${String(origin || 'https://kryss.ifix.no').replace(/\/+$/, '')}/#import`,
  };

  if (validation?.draft?.requestId) {
    payload.requestId = validation.draft.requestId;
  }

  return payload;
}

/**
 * Bygg ferdig, trygg retur-URL med strukturerte query-parametrar (og spesiell
 * støtte for iOS `shortcuts://run-shortcut?name=...` slik at Apple Snarvegar
 * tek imot svaret direkte som tekst-inndata).
 */
export function buildAssistantReturnUrl(rawReturnUrl, payload) {
  const check = validateReturnUrl(rawReturnUrl);
  if (!check.valid) return null;

  const jsonCompact = JSON.stringify(payload);

  // iOS Snarvegar (shortcuts://run-shortcut?name=...) brukar &input=text&text=...
  if (check.scheme === 'shortcuts:') {
    const url = new URL(check.normalizedUrl);
    url.searchParams.set('input', 'text');
    url.searchParams.set('text', jsonCompact);
    return url.toString();
  }

  // Android intent:// — bevar fragmentet (#Intent;...;end) urørt
  if (check.scheme === 'intent:') {
    const hashIdx = check.normalizedUrl.indexOf('#');
    const basePart = hashIdx >= 0 ? check.normalizedUrl.slice(0, hashIdx) : check.normalizedUrl;
    const fragPart = hashIdx >= 0 ? check.normalizedUrl.slice(hashIdx) : '';
    const sep = basePart.includes('?') ? '&' : '?';
    const qs = new URLSearchParams({
      kryss_status: String(payload.status || ''),
      kryss_code: String(payload.code || ''),
      kryss_followup: String(payload.followupQuestion || ''),
      kryss_payload: jsonCompact,
    });
    if (payload.requestId) qs.set('requestId', String(payload.requestId));
    return `${basePart}${sep}${qs.toString()}${fragPart}`;
  }

  const url = new URL(check.normalizedUrl);
  url.searchParams.set('kryss_status', String(payload.status || ''));
  url.searchParams.set('kryss_code', String(payload.code || ''));
  if (Array.isArray(payload.missingFields) && payload.missingFields.length > 0) {
    url.searchParams.set('kryss_missing', payload.missingFields.join(','));
  }
  url.searchParams.set('kryss_followup', String(payload.followupQuestion || ''));
  url.searchParams.set('kryss_payload', jsonCompact);
  if (payload.requestId) {
    url.searchParams.set('requestId', String(payload.requestId));
  }
  return url.toString();
}

/**
 * Formater eit kort og leseleg tekstsvar for Web Share API eller utklippstavle-fallback
 * når mål-assistenten ikkje støttar automatisk retur-URL.
 */
export function formatVoiceFollowupText(payload, lang = 'nn') {
  const nn = lang === 'nn';
  const lines = [
    nn ? 'Kryss-tilbakemelding til KI-assistent:' : 'Kryss-tilbakemelding til KI-assistent:',
    payload.followupQuestion || '',
    `Kode: ${payload.code || 'ERROR'}`,
  ];
  if (payload.missingFields?.length) {
    lines.push((nn ? 'Manglar: ' : 'Mangler: ') + payload.missingFields.join(', '));
  }
  if (payload.candidates?.locations?.length) {
    lines.push((nn ? 'Lokalitetsforslag: ' : 'Lokalitetsforslag: ') + payload.candidates.locations.map((l) => l.name).join(', '));
  }
  if (payload.candidates?.species?.length) {
    lines.push((nn ? 'Artsforslag: ' : 'Artsforslag: ') + payload.candidates.species.map((s) => s.name).join(', '));
  }
  lines.push(`JSON: ${JSON.stringify(payload)}`);
  return lines.filter(Boolean).join('\n');
}

/**
 * Bygg ei djup lenkje til Kryss frå strukturerte felt (nyttig for testing og instruksjonar).
 */
export function buildKiImportDeepLink(origin, fields = {}) {
  const base = `${String(origin || 'https://kryss.ifix.no').replace(/\/+$/, '')}/#import`;
  const qs = new URLSearchParams();
  const map = [
    ['art', fields.species],
    ['taxonId', fields.taxonId],
    ['lokalitet', fields.location],
    ['siteId', fields.siteId],
    ['artsgruppe', fields.group],
    ['aktivitet', fields.activity],
    ['alder', fields.stage],
    ['kjonn', fields.gender],
    ['antall', fields.count],
    ['ca', fields.estimated ? '1' : ''],
    ['ukjentAntall', fields.unknownCount ? '1' : ''],
    ['enhet', fields.unit],
    ['metode', fields.discoveryMethod],
    ['kommentar', fields.comment],
    ['privatKommentar', fields.privateComment],
    ['dato', fields.date],
    ['fra', fields.time],
    ['til', fields.timeTo],
    ['assistent', fields.assistant],
    ['returnUrl', fields.returnUrl],
    ['autoReturn', fields.autoReturn === false ? '0' : (fields.returnUrl ? '1' : '')],
    ['requestId', fields.requestId],
  ];
  for (const [key, val] of map) {
    if (val != null && String(val).trim() !== '') {
      qs.set(key, String(val).trim());
    }
  }
  return `${base}?${qs.toString()}`;
}

/**
 * Generer klipp-og-lim-instruksjon til brukaren sin eigen KI-assistent
 * (Gemini, Copilot, iPhone Snarvegar eller eigendefinert) på nynorsk eller bokmål.
 */
export function buildAssistantInstructions(origin, {
  assistant = 'gemini',
  lang = 'nn',
  returnUrl = '',
} = {}) {
  const base = String(origin || 'https://kryss.ifix.no').replace(/\/+$/, '');
  const nn = lang === 'nn';
  const effectiveReturn = returnUrl || (
    assistant === 'shortcuts'
      ? 'shortcuts://run-shortcut?name=Kryss%20KI'
      : assistant === 'copilot'
        ? 'ms-copilot://'
        : assistant === 'gemini'
          ? 'gemini://'
          : ''
  );

  const groupsLine = KI_SPECIES_GROUPS
    .map((g) => `${g.id}=${nn ? g.nameNn : g.nameNb}${g.requiresPrivateSite ? (nn ? ' (eigen privat lokalitet)' : ' (egen privat lokalitet)') : (nn ? ' (offentleg/privat lokalitet)' : ' (offentlig/privat lokalitet)')}`)
    .join(', ');

  const exampleLink = buildKiImportDeepLink(base, {
    species: 'Blåmeis',
    location: 'Østensjøvannet',
    group: '8',
    activity: 'Sang/spill i hekketid og passende hekkebiotop',
    stage: 'Adult',
    gender: 'Hann',
    count: '2',
    comment: 'Syng i bjørk ved stien',
    assistant,
    returnUrl: effectiveReturn,
  });

  if (nn) {
    return [
      'Du er stemmeassistenten min for naturregistrering i PWA-appen Kryss (Artsobservasjoner.no).',
      'Når eg dikterer ein observasjon, skal du tolka han og laga ei djup lenkje på formatet:',
      `${base}/#import?art=<art>&lokalitet=<lokalitet>&artsgruppe=<id>&aktivitet=<aktivitet>&alder=<alder/stadium>&kjonn=<kjønn>&antall=<tal>&enhet=<eining>&metode=<metode>&kommentar=<kommentar>${effectiveReturn ? `&assistent=${assistant}&returnUrl=${encodeURIComponent(effectiveReturn)}` : ''}`,
      '',
      'Reglar for Artsobservasjoner:',
      `- Artsgrupper: ${groupsLine}.`,
      '- Fuglar (8) kan registrerast på både offentlege lokalitetar og gyldige eigne private lokalitetar. Alle andre artsgrupper krev eigen privat lokalitet.',
      '- Bruk berre felt som høyrer til artsgruppa (t.d. ikkje aktivitet på karplantar/sopp/mosar/lav/algar; «I par» krev partal >= 2).',
      '- Bruk vanlege norske artsnamn (bokmål eller nynorsk) eller vitskapleg namn.',
      '- Opne lenkja (eller gi ho som klikkbar lenkje) slik at eg kan stadfesta funnet i Kryss før det vert lagt i lista.',
      '- Dersom Kryss returnerer ein strukturert feil (kryss_code, kryss_followup, kryss_candidates), still oppfølgingsspørsmålet med stemme og lag ei oppdatert lenkje når eg svarar.',
      '',
      `Døme: ${exampleLink}`,
    ].join('\n');
  }

  return [
    'Du er stemmeassistenten min for naturregistrering i PWA-appen Kryss (Artsobservasjoner.no).',
    'Når jeg dikterer en observasjon, skal du tolke den og lage en dyp lenke på formatet:',
    `${base}/#import?art=<art>&lokalitet=<lokalitet>&artsgruppe=<id>&aktivitet=<aktivitet>&alder=<alder/stadium>&kjonn=<kjønn>&antall=<antall>&enhet=<enhet>&metode=<metode>&kommentar=<kommentar>${effectiveReturn ? `&assistent=${assistant}&returnUrl=${encodeURIComponent(effectiveReturn)}` : ''}`,
    '',
    'Regler for Artsobservasjoner:',
    `- Artsgrupper: ${groupsLine}.`,
    '- Fugler (8) kan registreres på både offentlige lokaliteter og gyldige egne private lokaliteter. Alle andre artsgrupper krever egen privat lokalitet.',
    '- Bruk bare felt som hører til artsgruppen (f.eks. ikke aktivitet på karplanter/sopp/moser/lav/alger; «I par» krever partall >= 2).',
    '- Bruk vanlige norske artsnavn (bokmål eller nynorsk) eller vitenskapelig navn.',
    '- Åpne lenken (eller gi den som klikkbar lenke) slik at jeg kan bekrefte funnet i Kryss før det legges i listen.',
    '- Hvis Kryss returnerer en strukturert feil (kryss_code, kryss_followup, kryss_candidates), still oppfølgingsspørsmålet med stemme og lag en oppdatert lenke når jeg svarer.',
    '',
    `Eksempel: ${exampleLink}`,
  ].join('\n');
}

/**
 * Hjelpar for å formatera visningsnamn på ein validert art i stadfestingsdialogen.
 */
export function formatValidatedSpeciesName(species, lang = 'nn') {
  if (!species) return '';
  return speciesDisplayName(species, lang);
}
