/**
 * Tryggingskopi og gjenoppretting av appinnstillingar for Kryss.
 *
 * Eksporterer og validerer ei lett, flyttbar JSON-fil med brukaren sine
 * personlege innstillingar på tvers av økter og einingar.
 *
 * Kva som ER med:
 *  - Utsjånad og grep: språk, tema (lys/mørk), fargepalett, tekststorleik, tommelgrep
 *  - Tommeltastatur: av/på og storleik/utbreiing i breidd og høgd
 *  - Artsgrupper: synlege grupper, rekkjefølgje, fleirval i søk og avhuka grupper
 *  - Snøggknappar: aktivitets- og livsstadiumknappar (0–20) per artsgruppe,
 *    rad-deling (Rad 1/Rad 2) og maks forkortingslengd
 *  - Feltregistrering og kart: 5-min avrunding, ukjent antal, andre sine private
 *    lokalitetar, tving offline artssøk, talesøk på/av, kartgrunnlag, kartvising,
 *    søkjeradius, sortering av lokalitetsforslag og auto-tøm etter AO-publisering
 *  - Sjølvlærande talegjenkjenning: eigne tekstpar (råtekst → art)
 *  - Medobservatørar: namn, alias og ao3Id (alltid med `active: false` ved gjenoppretting)
 *
 * Kva som medvite IKKJE er med:
 *  - Offline-område (store kartfliser med 180-dagars TTL og mellombels lokalitetscache)
 *  - Varsel (krev nettlesartillating, einingsspesifikt push-abonnement og evt. AO-passord)
 *  - Innlogging og øktdata (ao_tokens, ao_username, ao_password, privat lokalitetscache)
 *  - Observasjonar (har eigen tryggingskopi rett ved sida av)
 *  - Einingsspesifikk maskinvare/diagnose (mikrofon-deviceId, Whisper-modell og -diagnose)
 */

import { VERSION } from './version.js';
import { getLanguage, setLanguage, SUPPORTED_LANGUAGES } from './i18n.js';
import {
  MAX_ACTIVITY_PILLS,
  MAX_ACTIVITY_PILLS_PER_ROW,
  ACTIVITY_SHORT_MAX_DEFAULT,
  ACTIVITY_SHORT_MAX_LIMIT,
  ACTIVITY_ROW1_COUNT_PREFIX,
  STAGE_PILLS_KEY_PREFIX,
  STAGE_ROW1_COUNT_PREFIX,
  loadShortMaxLen,
  saveShortMaxLen,
  loadAllowUnknownCount,
  saveAllowUnknownCount,
  loadRoundTime5,
  saveRoundTime5,
  loadBekreftSending,
  saveBekreftSending,
  loadAoSearchRadius,
  saveAoSearchRadius,
  loadLocationSortMode,
  saveLocationSortMode,
  loadAoDirectAutoClear,
  saveAoDirectAutoClear,
  loadMedobs,
  saveMedobs,
  saveActivityPills,
  saveActivityRow1Count,
  saveStagePills,
  saveStageRow1Count,
} from './storage.js';
import {
  VISIBLE_SPECIES_GROUPS_KEY,
  MULTI_SELECT_SPECIES_GROUPS_KEY,
  CHECKED_SPECIES_GROUPS_KEY,
  ORDER_SPECIES_GROUPS_KEY,
} from './species-group-prefs.js';
import {
  buildSpeechPairsExportPayload,
  importSpeechPairsFromText,
  validateAndNormalizeSpeechPair,
} from './speech-learning.js';
import { MAP_BASELAYER_STORAGE_KEY, MAP_BASELAYER_ORDER } from './map-tiles.js';

export const SETTINGS_BACKUP_TYPE = 'kryss-settings-backup';
export const SETTINGS_BACKUP_SCHEMA_VERSION = 1;
export const MAX_SETTINGS_BACKUP_BYTES = 512 * 1024; // 512 KB

const VALID_THEMES = ['light', 'dark', 'clean'];
const VALID_HANDS = ['left', 'right'];
const VALID_MAP_LABELS = ['1', '0', 'uten-linjer'];
const VALID_SORT_MODES = ['standard', 'avstand'];

const TEXT_SIZE_MIN = -2;
const TEXT_SIZE_MAX = 6;
const KB_WIDTH_MIN = 56;
const KB_WIDTH_MAX = 100;
const KB_HEIGHT_MIN = 156;
const KB_HEIGHT_MAX = 340;
const RADIUS_MIN = 500;
const RADIUS_MAX = 3000;

const GROUP_ID_RE = /^[A-Za-z0-9_-]{1,16}$/;
const ACTIVITY_GROUP_KEY_RE = /^activityPills_group_([A-Za-z0-9_-]{1,16})_v1$/;
const STAGE_GROUP_KEY_RE = /^stagePills_group_([A-Za-z0-9_-]{1,16})_v1$/;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const PALETTE_COLOR_KEYS = [
  'canvas', 'surface', 'subtle', 'border', 'borderStrong',
  'ink', 'inkSecondary', 'inkMuted',
  'segTrack', 'segActiveBg', 'segActiveInk', 'segActiveBorder',
  'accent', 'actionBg', 'actionInk', 'cta', 'ctaInk', 'positive', 'danger',
];

function safeGetItem(key) {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function safeSetItem(key, value) {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, String(value));
    }
  } catch {
    // Ignorer ved full lagring eller privat nettlesing
  }
}

function safeRemoveItem(key) {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(key);
    }
  } catch {
    // Ignorer
  }
}

function listLocalStorageKeys() {
  try {
    if (typeof localStorage === 'undefined') return [];
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (typeof k === 'string') keys.push(k);
    }
    return keys;
  } catch {
    return [];
  }
}

function readJson(key) {
  const raw = safeGetItem(key);
  if (raw === null || raw === '') return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function normalizeHex(val) {
  if (typeof val !== 'string') return null;
  const s = val.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(s)) {
    return (`#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`).toLowerCase();
  }
  return null;
}

function sanitizePaletteMode(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = {};
  let validCount = 0;
  for (const key of PALETTE_COLOR_KEYS) {
    const hex = normalizeHex(raw[key]);
    if (hex) {
      out[key] = hex;
      validCount += 1;
    }
  }
  return validCount > 0 ? out : null;
}

function sanitizePalette(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) return null;
  const light = sanitizePaletteMode(raw.light);
  const dark = sanitizePaletteMode(raw.dark);
  if (!light && !dark) return null;
  const clean = {};
  if (typeof raw.preset === 'string' && raw.preset.trim()) clean.preset = raw.preset.trim().slice(0, 40);
  if (typeof raw.lightPreset === 'string' && raw.lightPreset.trim()) clean.lightPreset = raw.lightPreset.trim().slice(0, 40);
  if (typeof raw.darkPreset === 'string' && raw.darkPreset.trim()) clean.darkPreset = raw.darkPreset.trim().slice(0, 40);
  if (light) clean.light = light;
  if (dark) clean.dark = dark;
  return clean;
}

function sanitizeGroupId(raw) {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  if (!s || FORBIDDEN_KEYS.has(s) || !GROUP_ID_RE.test(s)) return null;
  return s;
}

function sanitizeGroupIdArray(raw) {
  if (!Array.isArray(raw)) return null;
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    const gid = sanitizeGroupId(item);
    if (gid && !seen.has(gid)) {
      seen.add(gid);
      out.push(gid);
    }
  }
  return out.length > 0 ? out : null;
}

function sanitizePillsArray(raw) {
  if (!Array.isArray(raw)) return null;
  const out = [];
  for (const item of raw) {
    if (out.length >= MAX_ACTIVITY_PILLS) break;
    if (!item || typeof item !== 'object') continue;
    const label = typeof item.label === 'string' ? item.label.trim().slice(0, 120) : '';
    const value = item.value === null || item.value === undefined ? '' : String(item.value).trim().slice(0, 40);
    if (!label && value === '') continue;
    const pill = { label, value };
    if (typeof item.short === 'string') {
      const short = item.short.trim().slice(0, ACTIVITY_SHORT_MAX_LIMIT);
      if (short) pill.short = short;
    }
    out.push(pill);
  }
  return out;
}

function sanitizeRow1Count(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > MAX_ACTIVITY_PILLS_PER_ROW) return null;
  return n;
}

function sanitizeKbSize(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const w = Number(raw.widthPct);
  const h = Number(raw.heightPx);
  if (!Number.isFinite(w) || !Number.isFinite(h)) return null;
  return {
    widthPct: Math.round(Math.max(KB_WIDTH_MIN, Math.min(KB_WIDTH_MAX, w))),
    heightPx: Math.round(Math.max(KB_HEIGHT_MIN, Math.min(KB_HEIGHT_MAX, h))),
  };
}

function sanitizeCoObservers(raw) {
  if (!Array.isArray(raw)) return null;
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const name = typeof item.name === 'string' ? item.name.trim().slice(0, 120) : '';
    if (!name) continue;
    const dedupKey = name.toLocaleLowerCase('nb');
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    const entry = { name };
    if (typeof item.alias === 'string' && item.alias.trim()) {
      entry.alias = item.alias.trim().slice(0, 80);
    }
    const ao3Id = Number(item.ao3Id);
    if (Number.isInteger(ao3Id) && ao3Id > 0) {
      entry.ao3Id = ao3Id;
    }
    out.push(entry);
    if (out.length >= 100) break;
  }
  return out;
}

function collectActivityPills() {
  const result = {};
  const keys = listLocalStorageKeys();

  const ensureGroup = (gid) => {
    if (!result[gid]) result[gid] = { pills: null, row1Count: null };
    return result[gid];
  };

  for (const key of keys) {
    let gid = null;
    if (key === 'activityPills_v1') gid = '8';
    else if (key === 'activityPills_mammals_v1') gid = '11';
    else {
      const m = key.match(ACTIVITY_GROUP_KEY_RE);
      if (m) gid = sanitizeGroupId(m[1]);
    }
    if (gid) {
      const parsed = readJson(key);
      if (parsed && parsed.version === 1 && Array.isArray(parsed.pills)) {
        const clean = sanitizePillsArray(parsed.pills);
        if (clean !== null) {
          ensureGroup(gid).pills = clean;
        }
      }
      continue;
    }

    if (key.startsWith(ACTIVITY_ROW1_COUNT_PREFIX)) {
      const rawGid = sanitizeGroupId(key.slice(ACTIVITY_ROW1_COUNT_PREFIX.length));
      if (!rawGid) continue;
      const count = sanitizeRow1Count(safeGetItem(key));
      if (count !== null) {
        ensureGroup(rawGid).row1Count = count;
      }
    }
  }

  return result;
}

function collectStagePills() {
  const result = {};
  const keys = listLocalStorageKeys();

  const ensureGroup = (gid) => {
    if (!result[gid]) result[gid] = { pills: null, row1Count: null };
    return result[gid];
  };

  for (const key of keys) {
    const m = key.match(STAGE_GROUP_KEY_RE);
    if (m) {
      const gid = sanitizeGroupId(m[1]);
      if (!gid) continue;
      const parsed = readJson(key);
      if (parsed && parsed.version === 1 && Array.isArray(parsed.pills)) {
        const clean = sanitizePillsArray(parsed.pills);
        if (clean !== null) {
          ensureGroup(gid).pills = clean;
        }
      }
      continue;
    }

    if (key.startsWith(STAGE_ROW1_COUNT_PREFIX)) {
      const rawGid = sanitizeGroupId(key.slice(STAGE_ROW1_COUNT_PREFIX.length));
      if (!rawGid) continue;
      const count = sanitizeRow1Count(safeGetItem(key));
      if (count !== null) {
        ensureGroup(rawGid).row1Count = count;
      }
    }
  }

  return result;
}

/**
 * Byggjer eit strukturert tryggingskopi-objekt med alle bærbare appinnstillingar.
 *
 * @param {{ nowMs?: number }} [options]
 * @returns {object}
 */
export function buildSettingsBackupPayload({ nowMs = Date.now() } = {}) {
  const rawTheme = safeGetItem('ao_theme');
  const theme = VALID_THEMES.includes(rawTheme) ? rawTheme : 'light';

  const rawHand = safeGetItem('ao_hand_v1');
  const hand = rawHand === 'left' ? 'left' : 'right';

  const rawTextSize = parseInt(safeGetItem('ao_text_size_v1'), 10);
  const textSize = Number.isNaN(rawTextSize)
    ? 0
    : Math.max(TEXT_SIZE_MIN, Math.min(TEXT_SIZE_MAX, rawTextSize));

  const palette = sanitizePalette(readJson('ao_color_palette_v1'));

  const thumbKbEnabled = safeGetItem('ao_thumb_kb_v2') !== 'off';
  const thumbKbSize = sanitizeKbSize(readJson('ao_thumb_kb_size_v1'));

  const visibleGroups = sanitizeGroupIdArray(readJson(VISIBLE_SPECIES_GROUPS_KEY));
  const orderGroups = sanitizeGroupIdArray(readJson(ORDER_SPECIES_GROUPS_KEY));
  const multiSelect = safeGetItem(MULTI_SELECT_SPECIES_GROUPS_KEY) === '1';
  const checkedGroups = sanitizeGroupIdArray(readJson(CHECKED_SPECIES_GROUPS_KEY));

  const rawBaseLayer = safeGetItem(MAP_BASELAYER_STORAGE_KEY);
  const mapBaseLayer = MAP_BASELAYER_ORDER.includes(rawBaseLayer) ? rawBaseLayer : null;

  const rawMapLabels = safeGetItem('mapShowLabels_v1');
  const mapShowLabels = VALID_MAP_LABELS.includes(rawMapLabels) ? rawMapLabels : null;

  const rawRadius = safeGetItem('ao_search_radius_v1');
  const aoSearchRadius = rawRadius !== null ? loadAoSearchRadius() : null;

  const rawSortMode = safeGetItem('location_sort_mode_v1');
  const locationSortMode = VALID_SORT_MODES.includes(rawSortMode) ? loadLocationSortMode() : null;

  const speechExport = buildSpeechPairsExportPayload({ nowMs });
  const speechPairs = Array.isArray(speechExport?.pairs) ? speechExport.pairs : [];

  const medobsRaw = loadMedobs();
  const coObservers = sanitizeCoObservers(medobsRaw) || [];

  return {
    app: 'kryss',
    type: SETTINGS_BACKUP_TYPE,
    schemaVersion: SETTINGS_BACKUP_SCHEMA_VERSION,
    appVersion: VERSION,
    exportedAt: new Date(nowMs).toISOString(),
    settings: {
      appearance: {
        language: getLanguage(),
        theme,
        textSize,
        hand,
        palette,
      },
      thumbKeyboard: {
        enabled: thumbKbEnabled,
        size: thumbKbSize,
      },
      speciesGroups: {
        visible: visibleGroups,
        order: orderGroups,
        multiSelect,
        checked: checkedGroups,
      },
      quickPills: {
        shortMaxLen: loadShortMaxLen(),
        activity: collectActivityPills(),
        stage: collectStagePills(),
      },
      fieldAndMap: {
        roundTime5: loadRoundTime5(),
        allowUnknownCount: loadAllowUnknownCount(),
        bekreftSending: loadBekreftSending(),
        showPrivateSitesOnMap: safeGetItem('showPrivateSitesOnMap') === '1',
        forceOfflineSpecies: safeGetItem('forceOfflineSpecies') === '1',
        taleKommandoer: safeGetItem('taleKommandoer_v1') !== '0',
        mapBaseLayer,
        mapShowLabels,
        aoSearchRadius,
        locationSortMode,
        aoDirectAutoClear: loadAoDirectAutoClear(),
      },
      speechPairs,
      coObservers,
    },
  };
}

/**
 * Serialiserer tryggingskopien til pent formatert JSON.
 *
 * @param {{ nowMs?: number }} [options]
 * @returns {string}
 */
export function exportSettingsBackupJson(options = {}) {
  return JSON.stringify(buildSettingsBackupPayload(options), null, 2);
}

/**
 * Validerer og normaliserer ein opplasta JSON-streng for appinnstillingar.
 * Skriv INGENTING til localStorage — bruk `applySettingsBackup()` etter
 * at brukaren har stadfesta gjenopprettinga.
 *
 * @param {string} jsonText
 * @param {{ nowMs?: number }} [options]
 * @returns {{ ok: true, normalized: object, summary: object } | { ok: false, errorCode: string }}
 */
export function parseAndValidateSettingsBackup(jsonText, { nowMs = Date.now() } = {}) {
  if (typeof jsonText !== 'string' || !jsonText.trim()) {
    return { ok: false, errorCode: 'empty_file' };
  }
  const byteLen = typeof TextEncoder !== 'undefined'
    ? new TextEncoder().encode(jsonText).length
    : jsonText.length;
  if (byteLen > MAX_SETTINGS_BACKUP_BYTES) {
    return { ok: false, errorCode: 'file_too_large' };
  }

  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return { ok: false, errorCode: 'invalid_json' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, errorCode: 'invalid_format' };
  }

  // Gi tydeleg melding dersom brukaren valde ei observasjonsfil i staden
  if (parsed.type === 'observations-backup' || Array.isArray(parsed.observations)) {
    return { ok: false, errorCode: 'observations_backup_file' };
  }

  if (parsed.type !== SETTINGS_BACKUP_TYPE || !parsed.settings || typeof parsed.settings !== 'object' || Array.isArray(parsed.settings)) {
    return { ok: false, errorCode: 'invalid_format' };
  }

  const s = parsed.settings;
  const normalized = {};
  const categories = [];

  // 1. Utsjånad og grep
  if (s.appearance && typeof s.appearance === 'object' && !Array.isArray(s.appearance)) {
    const a = {};
    if (typeof s.appearance.language === 'string') {
      const lang = s.appearance.language.trim().toLowerCase();
      if (SUPPORTED_LANGUAGES.includes(lang)) a.language = lang;
    }
    if (typeof s.appearance.theme === 'string' && VALID_THEMES.includes(s.appearance.theme)) {
      a.theme = s.appearance.theme;
    }
    if (s.appearance.textSize !== undefined && s.appearance.textSize !== null) {
      const n = Number(s.appearance.textSize);
      if (Number.isFinite(n)) {
        a.textSize = Math.round(Math.max(TEXT_SIZE_MIN, Math.min(TEXT_SIZE_MAX, n)));
      }
    }
    if (typeof s.appearance.hand === 'string' && VALID_HANDS.includes(s.appearance.hand)) {
      a.hand = s.appearance.hand;
    }
    if ('palette' in s.appearance) {
      a.palette = s.appearance.palette === null ? null : sanitizePalette(s.appearance.palette);
    }
    if (Object.keys(a).length > 0) {
      normalized.appearance = a;
      categories.push('appearance');
    }
  }

  // 2. Tommeltastatur
  if (s.thumbKeyboard && typeof s.thumbKeyboard === 'object' && !Array.isArray(s.thumbKeyboard)) {
    const tk = {};
    if (typeof s.thumbKeyboard.enabled === 'boolean') {
      tk.enabled = s.thumbKeyboard.enabled;
    }
    if ('size' in s.thumbKeyboard) {
      tk.size = s.thumbKeyboard.size === null ? null : sanitizeKbSize(s.thumbKeyboard.size);
    }
    if (Object.keys(tk).length > 0) {
      normalized.thumbKeyboard = tk;
      categories.push('thumbKeyboard');
    }
  }

  // 3. Artsgrupper
  if (s.speciesGroups && typeof s.speciesGroups === 'object' && !Array.isArray(s.speciesGroups)) {
    const sg = {};
    if ('visible' in s.speciesGroups) {
      sg.visible = s.speciesGroups.visible === null ? null : sanitizeGroupIdArray(s.speciesGroups.visible);
    }
    if ('order' in s.speciesGroups) {
      sg.order = s.speciesGroups.order === null ? null : sanitizeGroupIdArray(s.speciesGroups.order);
    }
    if (typeof s.speciesGroups.multiSelect === 'boolean') {
      sg.multiSelect = s.speciesGroups.multiSelect;
    }
    if ('checked' in s.speciesGroups) {
      sg.checked = s.speciesGroups.checked === null ? null : sanitizeGroupIdArray(s.speciesGroups.checked);
    }
    if (Object.keys(sg).length > 0) {
      normalized.speciesGroups = sg;
      categories.push('speciesGroups');
    }
  }

  // 4. Aktivitets- og livsstadium-snøggknappar
  let pillGroupsCount = 0;
  if (s.quickPills && typeof s.quickPills === 'object' && !Array.isArray(s.quickPills)) {
    const qp = {};
    if (s.quickPills.shortMaxLen !== undefined && s.quickPills.shortMaxLen !== null) {
      const m = parseInt(s.quickPills.shortMaxLen, 10);
      if (Number.isFinite(m)) {
        qp.shortMaxLen = Math.max(1, Math.min(ACTIVITY_SHORT_MAX_LIMIT, m));
      }
    }
    if (s.quickPills.activity && typeof s.quickPills.activity === 'object' && !Array.isArray(s.quickPills.activity)) {
      const act = {};
      for (const [rawGid, cfg] of Object.entries(s.quickPills.activity)) {
        const gid = sanitizeGroupId(rawGid);
        if (!gid || !cfg || typeof cfg !== 'object' || Array.isArray(cfg)) continue;
        const entry = {};
        if ('pills' in cfg) {
          entry.pills = cfg.pills === null ? null : sanitizePillsArray(cfg.pills);
        }
        if ('row1Count' in cfg) {
          entry.row1Count = sanitizeRow1Count(cfg.row1Count);
        }
        if (entry.pills !== undefined || entry.row1Count !== undefined) {
          act[gid] = entry;
          pillGroupsCount += 1;
        }
      }
      qp.activity = act;
    }
    if (s.quickPills.stage && typeof s.quickPills.stage === 'object' && !Array.isArray(s.quickPills.stage)) {
      const stg = {};
      for (const [rawGid, cfg] of Object.entries(s.quickPills.stage)) {
        const gid = sanitizeGroupId(rawGid);
        if (!gid || !cfg || typeof cfg !== 'object' || Array.isArray(cfg)) continue;
        const entry = {};
        if ('pills' in cfg) {
          entry.pills = cfg.pills === null ? null : sanitizePillsArray(cfg.pills);
        }
        if ('row1Count' in cfg) {
          entry.row1Count = sanitizeRow1Count(cfg.row1Count);
        }
        if (entry.pills !== undefined || entry.row1Count !== undefined) {
          stg[gid] = entry;
          pillGroupsCount += 1;
        }
      }
      qp.stage = stg;
    }
    if (Object.keys(qp).length > 0) {
      normalized.quickPills = qp;
      categories.push('quickPills');
    }
  }

  // 5. Feltregistrering og kart
  if (s.fieldAndMap && typeof s.fieldAndMap === 'object' && !Array.isArray(s.fieldAndMap)) {
    const fm = {};
    for (const boolKey of ['roundTime5', 'allowUnknownCount', 'bekreftSending', 'showPrivateSitesOnMap', 'forceOfflineSpecies', 'taleKommandoer', 'aoDirectAutoClear']) {
      if (typeof s.fieldAndMap[boolKey] === 'boolean') {
        fm[boolKey] = s.fieldAndMap[boolKey];
      }
    }
    if ('mapBaseLayer' in s.fieldAndMap) {
      fm.mapBaseLayer = MAP_BASELAYER_ORDER.includes(s.fieldAndMap.mapBaseLayer)
        ? s.fieldAndMap.mapBaseLayer
        : null;
    }
    if ('mapShowLabels' in s.fieldAndMap) {
      fm.mapShowLabels = VALID_MAP_LABELS.includes(s.fieldAndMap.mapShowLabels)
        ? s.fieldAndMap.mapShowLabels
        : null;
    }
    if ('aoSearchRadius' in s.fieldAndMap) {
      if (s.fieldAndMap.aoSearchRadius === null) {
        fm.aoSearchRadius = null;
      } else {
        const r = Number(s.fieldAndMap.aoSearchRadius);
        if (Number.isFinite(r) && r >= RADIUS_MIN && r <= RADIUS_MAX) {
          fm.aoSearchRadius = Math.round(r);
        }
      }
    }
    if ('locationSortMode' in s.fieldAndMap) {
      fm.locationSortMode = VALID_SORT_MODES.includes(s.fieldAndMap.locationSortMode)
        ? s.fieldAndMap.locationSortMode
        : null;
    }
    if (Object.keys(fm).length > 0) {
      normalized.fieldAndMap = fm;
      categories.push('fieldAndMap');
    }
  }

  // 6. Tekstpar for taleattkjenning
  let validSpeechPairs = [];
  if (Array.isArray(s.speechPairs)) {
    for (const rawPair of s.speechPairs) {
      if (!rawPair || typeof rawPair !== 'object' || rawPair.deletedAt) continue;
      const checked = validateAndNormalizeSpeechPair({ ...rawPair, deletedAt: null }, { nowMs });
      if (checked.ok) {
        validSpeechPairs.push(checked.pair);
      }
    }
    normalized.speechPairs = validSpeechPairs;
    categories.push('speechPairs');
  }

  // 7. Medobservatørar
  let validCoObservers = null;
  if (Array.isArray(s.coObservers)) {
    validCoObservers = sanitizeCoObservers(s.coObservers) || [];
    normalized.coObservers = validCoObservers;
    categories.push('coObservers');
  }

  if (categories.length === 0) {
    return { ok: false, errorCode: 'empty_settings' };
  }

  const exportedAt = typeof parsed.exportedAt === 'string' && !Number.isNaN(Date.parse(parsed.exportedAt))
    ? parsed.exportedAt
    : null;

  return {
    ok: true,
    normalized,
    summary: {
      exportedAt,
      appVersion: typeof parsed.appVersion === 'string' ? parsed.appVersion.slice(0, 32) : null,
      categories,
      pillGroupsCount,
      speechPairsCount: validSpeechPairs.length,
      coObserversCount: Array.isArray(validCoObservers) ? validCoObservers.length : 0,
      hasCustomPalette: Boolean(normalized.appearance?.palette),
    },
  };
}

function clearExistingActivityPillKeys() {
  const keys = listLocalStorageKeys();
  for (const key of keys) {
    if (
      key === 'activityPills_v1' ||
      key === 'activityPills_mammals_v1' ||
      ACTIVITY_GROUP_KEY_RE.test(key) ||
      key.startsWith(ACTIVITY_ROW1_COUNT_PREFIX)
    ) {
      safeRemoveItem(key);
    }
  }
}

function clearExistingStagePillKeys() {
  const keys = listLocalStorageKeys();
  for (const key of keys) {
    if (
      STAGE_GROUP_KEY_RE.test(key) ||
      key.startsWith(STAGE_ROW1_COUNT_PREFIX)
    ) {
      safeRemoveItem(key);
    }
  }
}

/**
 * Gjenopprettar validerte appinnstillingar til localStorage og oppdaterer
 * aktivt tema, tekststorleik, tommelgrep og språk i DOM-en der tilgjengeleg.
 *
 * @param {object} normalized - Resultatet `normalized` frå `parseAndValidateSettingsBackup()`
 * @param {{ nowMs?: number }} [options]
 * @returns {{ restoredCategories: string[], speechPairsImported: number, speechPairsUpdated: number, coObserversRestored: number }}
 */
export function applySettingsBackup(normalized, { nowMs = Date.now() } = {}) {
  const restoredCategories = [];
  let speechPairsImported = 0;
  let speechPairsUpdated = 0;
  let coObserversRestored = 0;

  if (!normalized || typeof normalized !== 'object') {
    return { restoredCategories, speechPairsImported, speechPairsUpdated, coObserversRestored };
  }

  // 1. Utsjånad og grep
  if (normalized.appearance) {
    const a = normalized.appearance;
    if (a.language) {
      setLanguage(a.language);
    }
    if (a.theme) {
      safeSetItem('ao_theme', a.theme);
      if (typeof document !== 'undefined' && document.body) {
        document.body.classList.remove('theme-light', 'theme-clean');
        if (a.theme === 'light') document.body.classList.add('theme-light');
        else if (a.theme === 'clean') document.body.classList.add('theme-light', 'theme-clean');
      }
    }
    if ('palette' in a) {
      if (a.palette === null) {
        if (typeof window !== 'undefined' && window.__kryssPalette?.resetConfig) {
          window.__kryssPalette.resetConfig();
        } else {
          safeRemoveItem('ao_color_palette_v1');
        }
      } else if (typeof window !== 'undefined' && window.__kryssPalette?.saveConfig) {
        window.__kryssPalette.saveConfig(a.palette);
      } else {
        safeSetItem('ao_color_palette_v1', JSON.stringify(a.palette));
      }
    }
    if (typeof window !== 'undefined' && typeof window.__syncThemeColor === 'function') {
      window.__syncThemeColor();
    }
    if (typeof a.textSize === 'number') {
      const clamped = Math.max(TEXT_SIZE_MIN, Math.min(TEXT_SIZE_MAX, Math.round(a.textSize)));
      if (clamped === 0) safeRemoveItem('ao_text_size_v1');
      else safeSetItem('ao_text_size_v1', String(clamped));
      if (typeof window !== 'undefined' && typeof window.__applyTextSize === 'function') {
        window.__applyTextSize(clamped);
      } else if (typeof document !== 'undefined' && document.documentElement) {
        document.documentElement.style.setProperty('--text-size-offset', `${clamped}px`);
        document.documentElement.dataset.textSize = String(clamped);
      }
    }
    if (a.hand) {
      safeSetItem('ao_hand_v1', a.hand);
      if (typeof document !== 'undefined') {
        if (document.body) document.body.dataset.hand = a.hand;
        if (document.documentElement) document.documentElement.dataset.hand = a.hand;
      }
    }
    restoredCategories.push('appearance');
  }

  // 2. Tommeltastatur
  if (normalized.thumbKeyboard) {
    const tk = normalized.thumbKeyboard;
    if (typeof tk.enabled === 'boolean') {
      safeSetItem('ao_thumb_kb_v2', tk.enabled ? 'on' : 'off');
    }
    if ('size' in tk) {
      if (tk.size === null) {
        safeRemoveItem('ao_thumb_kb_size_v1');
      } else {
        safeSetItem('ao_thumb_kb_size_v1', JSON.stringify(tk.size));
      }
    }
    restoredCategories.push('thumbKeyboard');
  }

  // 3. Artsgrupper
  if (normalized.speciesGroups) {
    const sg = normalized.speciesGroups;
    if ('visible' in sg) {
      if (sg.visible === null) safeRemoveItem(VISIBLE_SPECIES_GROUPS_KEY);
      else safeSetItem(VISIBLE_SPECIES_GROUPS_KEY, JSON.stringify(sg.visible));
    }
    if ('order' in sg) {
      if (sg.order === null) safeRemoveItem(ORDER_SPECIES_GROUPS_KEY);
      else safeSetItem(ORDER_SPECIES_GROUPS_KEY, JSON.stringify(sg.order));
    }
    if (typeof sg.multiSelect === 'boolean') {
      safeSetItem(MULTI_SELECT_SPECIES_GROUPS_KEY, sg.multiSelect ? '1' : '0');
    }
    if ('checked' in sg) {
      if (sg.checked === null) {
        safeRemoveItem(CHECKED_SPECIES_GROUPS_KEY);
      } else {
        let nextChecked = sg.checked;
        if (Array.isArray(sg.visible) && sg.visible.length > 0) {
          const visSet = new Set(sg.visible);
          const filtered = nextChecked.filter((id) => visSet.has(id));
          nextChecked = filtered.length > 0 ? filtered : [sg.visible[0]];
        }
        safeSetItem(CHECKED_SPECIES_GROUPS_KEY, JSON.stringify(nextChecked));
      }
    }
    restoredCategories.push('speciesGroups');
  }

  // 4. Snøggknappar (aktivitet og livsstadium)
  if (normalized.quickPills) {
    const qp = normalized.quickPills;
    if (typeof qp.shortMaxLen === 'number') {
      saveShortMaxLen(qp.shortMaxLen);
    }
    if (qp.activity !== undefined) {
      clearExistingActivityPillKeys();
      for (const [gid, cfg] of Object.entries(qp.activity)) {
        if (Array.isArray(cfg.pills)) {
          saveActivityPills(cfg.pills, gid);
        }
        if (typeof cfg.row1Count === 'number') {
          saveActivityRow1Count(cfg.row1Count, gid);
        }
      }
    }
    if (qp.stage !== undefined) {
      clearExistingStagePillKeys();
      for (const [gid, cfg] of Object.entries(qp.stage)) {
        if (Array.isArray(cfg.pills)) {
          saveStagePills(cfg.pills, gid);
        }
        if (typeof cfg.row1Count === 'number') {
          saveStageRow1Count(cfg.row1Count, gid);
        }
      }
    }
    restoredCategories.push('quickPills');
  }

  // 5. Feltregistrering og kart
  if (normalized.fieldAndMap) {
    const fm = normalized.fieldAndMap;
    if (typeof fm.roundTime5 === 'boolean') saveRoundTime5(fm.roundTime5);
    if (typeof fm.allowUnknownCount === 'boolean') saveAllowUnknownCount(fm.allowUnknownCount);
    if (typeof fm.bekreftSending === 'boolean') saveBekreftSending(fm.bekreftSending);
    if (typeof fm.showPrivateSitesOnMap === 'boolean') {
      if (fm.showPrivateSitesOnMap) safeSetItem('showPrivateSitesOnMap', '1');
      else safeRemoveItem('showPrivateSitesOnMap');
    }
    if (typeof fm.forceOfflineSpecies === 'boolean') {
      if (fm.forceOfflineSpecies) safeSetItem('forceOfflineSpecies', '1');
      else safeRemoveItem('forceOfflineSpecies');
    }
    if (typeof fm.taleKommandoer === 'boolean') {
      safeSetItem('taleKommandoer_v1', fm.taleKommandoer ? '1' : '0');
    }
    if ('mapBaseLayer' in fm) {
      if (fm.mapBaseLayer === null) safeRemoveItem(MAP_BASELAYER_STORAGE_KEY);
      else safeSetItem(MAP_BASELAYER_STORAGE_KEY, fm.mapBaseLayer);
    }
    if ('mapShowLabels' in fm) {
      if (fm.mapShowLabels === null) safeRemoveItem('mapShowLabels_v1');
      else safeSetItem('mapShowLabels_v1', fm.mapShowLabels);
    }
    if ('aoSearchRadius' in fm) {
      if (fm.aoSearchRadius === null) safeRemoveItem('ao_search_radius_v1');
      else saveAoSearchRadius(fm.aoSearchRadius);
    }
    if ('locationSortMode' in fm) {
      if (fm.locationSortMode === null) safeRemoveItem('location_sort_mode_v1');
      else saveLocationSortMode(fm.locationSortMode);
    }
    if (typeof fm.aoDirectAutoClear === 'boolean') {
      saveAoDirectAutoClear(fm.aoDirectAutoClear);
    }
    restoredCategories.push('fieldAndMap');
  }

  // 6. Tekstpar for taleattkjenning (flettar trygt inn via speech-learning.js)
  if (Array.isArray(normalized.speechPairs)) {
    if (normalized.speechPairs.length > 0) {
      const res = importSpeechPairsFromText(
        JSON.stringify({ schemaVersion: 1, type: 'kryss_speech_pairs', pairs: normalized.speechPairs }),
        { nowMs },
      );
      if (res.ok) {
        speechPairsImported = res.imported;
        speechPairsUpdated = res.updated;
      }
    }
    restoredCategories.push('speechPairs');
  }

  // 7. Medobservatørar (alltid active: false — aktiv-flagget er dagens turval på denne eininga)
  if (Array.isArray(normalized.coObservers)) {
    const cleanList = normalized.coObservers.map((it) => {
      const row = { name: it.name, alias: it.alias || '', active: false };
      if (Number.isInteger(it.ao3Id) && it.ao3Id > 0) row.ao3Id = it.ao3Id;
      return row;
    });
    saveMedobs(cleanList);
    coObserversRestored = cleanList.length;
    restoredCategories.push('coObservers');
  }

  if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
    try {
      window.dispatchEvent(new CustomEvent('settings-backup:restored', {
        detail: { restoredCategories, speechPairsImported, speechPairsUpdated, coObserversRestored },
      }));
    } catch {
      // Ignorer
    }
  }

  return {
    restoredCategories,
    speechPairsImported,
    speechPairsUpdated,
    coObserversRestored,
  };
}
