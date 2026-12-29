/**
 * tale.js — Lokalt og offline talesøk etter fuglearter/underarter (Modus A) og lokaliteter (Modus B).
 *
 * Når Nasjonalbibliotekets offline NB-Whisper-modell (onnx-community/nb-whisper-base-ONNX)
 * er lastet ned i Innstillinger, brukes lokal Web Worker-transkripsjon med 16 kHz mono
 * lydopptak og kontekst-prompt (kuraterte norske fuglenavn for artssøk, nære/lagrede
 * stedsnavn for lokalitetssøk) etterfulgt av norsk dialekt-/nynorsk-/bokmålsnormalisering
 * og Levenshtein fuzzy-matching.
 *
 * Når NB-Whisper ikke er lastet ned, faller modulen trygt tilbake på nettleserens
 * innebygde SpeechRecognition API for lokalt søk.
 */

import * as speciesOffline from './species_offline.js';
import { sokArter } from './species-search.js';
import { t } from './i18n.js';
import { createAudioRecorder, AudioRecorderError } from './audio-recorder.js';
import {
  CURATED_BIRD_SEED_NAMES,
  isWhisperModelReady,
  terminateWhisperWorker,
  transcribeAudioWithWhisper,
  warmUpWhisperWorker,
  writeLastRecordingDiagnostics,
} from './whisper-manager.js';
import {
  AUTO_SELECT_THRESHOLD,
  buildAllSpeciesTargets,
  buildSeasonalSpeciesSeedNames,
  cleanTranscriptText,
  matchSpeciesTranscript,
  matchLocalityTranscript,
  parseVoiceCommand,
  readLocalSeasonalContext,
} from './tale-matcher.js';
import { toLocalISOString } from './utils.js';
import { isValidPairCount } from './form-state.js';
import {
  activityBokmalName,
  genderBokmalName,
  speciesDisplayName,
} from './storage.js';
import {
  applyLearnedAliasMatches,
  recordLearnedSpeciesPair,
  initSpeechLearningSync,
} from './speech-learning.js';
import { getActiveSearchGroupIds } from './species-group-prefs.js';
import { getCachedSpeciesGroupsIndex } from './api.js';

const MAKS_SEK = 10;
const HOLD_THRESHOLD_MS = 350;

// Hurtigbuffer for ferdigbygde fuzzy-mål per språk og artsgruppe (unngår gjenteken prosessering)
let cachedSpeciesTargets = null;
let cachedSpeciesLang = null;
let cachedSpeciesRawRef = null;
const cachedGroupTargets = new Map();
let aktivTaleCtrl = null;

function normaliserTekst(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFC')
    .replace(/[.,!?;:"'«»()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hentBrukerSprak() {
  try {
    const lang = localStorage.getItem('app_language_v1');
    if (lang === 'nb' || lang === 'nn') return lang;
    const legacy = localStorage.getItem('nynorsk_artsnavn_v1');
    if (legacy === '0') return 'nb';
    if (legacy === '1') return 'nn';
  } catch {
    // Ignorer localStorage-feil
  }
  return 'nn';
}

function leggTilUnik(liste, sett, verdi) {
  const v = normaliserTekst(verdi);
  if (!v || sett.has(v)) return;
  sett.add(v);
  liste.push(v);
}

function leggTilFlertallsVarianter(ord, liste, sett) {
  if (!ord || ord.length < 4) return;
  if (ord.endsWith('ene') || ord.endsWith('ane')) {
    leggTilUnik(liste, sett, ord.slice(0, -2));
    leggTilUnik(liste, sett, ord.slice(0, -3));
  } else if (ord.endsWith('er') || ord.endsWith('ar')) {
    leggTilUnik(liste, sett, ord.slice(0, -1));
    leggTilUnik(liste, sett, ord.slice(0, -2));
  } else if (ord.endsWith('en') && ord.length >= 5) {
    leggTilUnik(liste, sett, ord.slice(0, -2));
    leggTilUnik(liste, sett, `${ord.slice(0, -2)}e`);
  }
}

/**
 * Lager prioriterte søkevarianter fra en talt streng:
 * - normalisert tekst som den ble hørt
 * - uten innledende ubestemt artikkel («en/ei/et blåmeis» -> «blåmeis»)
 * - sammenslått ord for norske sammensatte navn («grå måke» -> «gråmåke»)
 * - enkle flertallsformer til entall («gråmåker» -> «gråmåke», «sidensvanser» -> «sidensvans»)
 *
 * @param {string} tekst
 * @returns {string[]}
 */
export function genererTaleSoketermer(tekst) {
  const ren = normaliserTekst(tekst);
  if (!ren) return [];

  const liste = [];
  const sett = new Set();

  leggTilUnik(liste, sett, ren);

  const utenArtikkel = ren.replace(/^(?:en|ei|et|ein)\s+/i, '').trim();
  const baser = utenArtikkel && utenArtikkel !== ren ? [ren, utenArtikkel] : [ren];
  for (const b of baser) {
    leggTilUnik(liste, sett, b);
    const ord = b.split(' ').filter(Boolean);
    if (ord.length >= 2) {
      leggTilUnik(liste, sett, ord.join(''));
    }
  }

  for (const b of [...liste]) {
    leggTilFlertallsVarianter(b, liste, sett);
  }

  return liste;
}

function normaliserArtsgruppeId(raw) {
  const s = String(raw || '8').trim();
  return /^\d+$/.test(s) ? s : '8';
}

function normaliserArtsgruppeListe(rawGroups, fallbackGroup = '8') {
  const fallback = normaliserArtsgruppeId(fallbackGroup);
  if (!Array.isArray(rawGroups) || rawGroups.length === 0) {
    return [fallback];
  }
  const seen = new Set();
  const out = [];
  for (const raw of rawGroups) {
    const s = String(raw ?? '').trim();
    if (!/^\d+$/.test(s) || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out.length > 0 ? out : [fallback];
}

function finnArtsgruppeMetaFraKjelder(gid, { groupMetaMap = null, enabledSpeciesGroups = null, fallbackMeta = null } = {}) {
  const id = normaliserArtsgruppeId(gid);
  if (groupMetaMap instanceof Map && groupMetaMap.has(id)) {
    return groupMetaMap.get(id) || null;
  }
  if (fallbackMeta && String(fallbackMeta.id) === id) {
    return fallbackMeta;
  }
  if (Array.isArray(enabledSpeciesGroups)) {
    const hit = enabledSpeciesGroups.find((g) => g && String(g.id) === id);
    if (hit) return hit;
  }
  const cachedIndex = getCachedSpeciesGroupsIndex();
  if (Array.isArray(cachedIndex?.groups)) {
    const hit = cachedIndex.groups.find((g) => g && String(g.id) === id);
    if (hit) return hit;
  }
  return null;
}

function tagMultiGroupItem(item, gid, meta, lang) {
  if (!item || typeof item !== 'object') return item;
  const id = normaliserArtsgruppeId(gid);
  const groupName = (lang === 'nn' ? (meta?.nameNn || meta?.nameNb) : (meta?.nameNb || meta?.nameNn)) || '';
  return {
    ...item,
    speciesGroupId: id,
    _groupIcon: item._groupIcon || meta?.icon || '',
    _groupName: item._groupName || groupName,
    _showGroupIcon: true,
  };
}

function erEksaktOffisieltTreff(transcript, cand) {
  const q = normaliserTekst(transcript);
  if (!q || !cand?.item) return false;
  return itemMatchTekster(cand.item).some((tx) => tx === q);
}

/**
 * Slår saman og rangerer kandidatar frå fleire avhuka artsgrupper slik at eksakte
 * treff, innlærde alias og høgast skår vinn uavhengig av kva gruppe som var aktiv først.
 *
 * @param {string} transcript
 * @param {Array<{ groupId: string, match: object | null, meta?: object | null }>} perGroupEntries
 * @param {{ maxCandidates?: number, preferredGroup?: string }} [options]
 */
function kombinerFlergruppeMatcher(transcript, perGroupEntries, options = {}) {
  const maxCandidates = Math.max(1, Number(options.maxCandidates) || 12);
  const preferredGroup = normaliserArtsgruppeId(options.preferredGroup || '8');
  const cleanTranscript = cleanTranscriptText(transcript);
  const normalizedTranscript = normaliserTekst(transcript);

  const byKey = new Map();
  for (const entry of perGroupEntries) {
    const gid = normaliserArtsgruppeId(entry?.groupId);
    const cands = Array.isArray(entry?.match?.candidates) ? entry.match.candidates : [];
    for (const cand of cands) {
      if (!cand?.item) continue;
      const tid = cand.item.taxonId ?? cand.item.id;
      const key = tid != null
        ? `${gid}:id:${tid}`
        : `${gid}:name:${normaliserTekst(cand.item.taxonName || cand.item.nameNob || cand.label || '')}`;
      const enriched = {
        ...cand,
        speciesGroupId: gid,
        _exactOfficial: erEksaktOffisieltTreff(transcript, cand),
      };
      const prev = byKey.get(key);
      if (!prev || (enriched.score ?? 0) > (prev.score ?? 0)) {
        byKey.set(key, enriched);
      }
    }
  }

  const allCands = Array.from(byKey.values());
  allCands.sort((a, b) => {
    const scoreA = a.score ?? 0;
    const scoreB = b.score ?? 0;
    if (Math.abs(scoreB - scoreA) > 0.015) {
      return scoreB - scoreA;
    }
    if (a._exactOfficial !== b._exactOfficial) {
      return a._exactOfficial ? -1 : 1;
    }
    if (Boolean(a.learnedAlias) !== Boolean(b.learnedAlias)) {
      return a.learnedAlias ? -1 : 1;
    }
    const textA = a.textScore ?? scoreA;
    const textB = b.textScore ?? scoreB;
    if (Math.abs(textB - textA) >= 0.02) {
      return textB - textA;
    }
    if (Boolean(a.isSubspecies) !== Boolean(b.isSubspecies)) {
      return a.isSubspecies ? 1 : -1;
    }
    const funnA = Number(a.item?.antallFunn ?? a.target?.antallFunn ?? 0) || 0;
    const funnB = Number(b.item?.antallFunn ?? b.target?.antallFunn ?? 0) || 0;
    if (funnB !== funnA) {
      return funnB - funnA;
    }
    const prefA = a.speciesGroupId === preferredGroup ? 1 : 0;
    const prefB = b.speciesGroupId === preferredGroup ? 1 : 0;
    return prefB - prefA;
  });

  const selected = allCands.slice(0, maxCandidates);
  // Sikra representasjon for andre valde grupper som har eit sterkt treff (>= 0.55)
  if (selected.length >= maxCandidates && allCands.length > maxCandidates) {
    const representedGroups = new Set(selected.map((c) => c.speciesGroupId));
    for (const extra of allCands.slice(maxCandidates)) {
      if ((extra.score ?? 0) < 0.55) break;
      if (representedGroups.has(extra.speciesGroupId)) continue;
      // Erstatt siste innslag dersom den gruppa allereie har fleire innslag i lista
      for (let i = selected.length - 1; i >= 1; i -= 1) {
        const gidAtI = selected[i].speciesGroupId;
        const countForGid = selected.filter((c) => c.speciesGroupId === gidAtI).length;
        if (countForGid > 1) {
          selected[i] = extra;
          representedGroups.add(extra.speciesGroupId);
          break;
        }
      }
    }
  }

  const cleanedCandidates = selected.map(({ _exactOfficial, ...rest }) => rest);
  const topMatch = cleanedCandidates[0] || null;
  const secondMatch = cleanedCandidates[1] || null;
  const confidence = topMatch
    ? (Number.isFinite(topMatch.confidence) ? Math.round(topMatch.confidence) : Math.round((topMatch.score ?? 0) * 100))
    : 0;

  let requiresConfirmation = false;
  let autoSelect = false;
  if (topMatch) {
    const topScore = topMatch.score ?? 0;
    const isHighConf = topScore >= AUTO_SELECT_THRESHOLD;
    const closeCrossGroupRival = Boolean(
      secondMatch &&
      secondMatch.speciesGroupId !== topMatch.speciesGroupId &&
      (secondMatch.score ?? 0) >= 0.72 &&
      (topScore - (secondMatch.score ?? 0)) < 0.06
    );
    const seasonalConfirm = Boolean(
      (topMatch.seasonStatus === 'out_of_season' || topMatch.seasonStatus === 'rare') &&
      !topMatch.locallyConfirmed &&
      !topMatch.learnedAlias
    );
    requiresConfirmation = seasonalConfirm || !isHighConf || closeCrossGroupRival;
    autoSelect = isHighConf && !requiresConfirmation;
  }

  const month = perGroupEntries.find((e) => e?.match?.month != null)?.match?.month ?? null;
  return {
    transcript: cleanTranscript,
    normalizedTranscript,
    topMatch,
    candidates: cleanedCandidates,
    autoSelect,
    requiresConfirmation,
    confidence,
    month,
  };
}

function stemmerMedArtsgruppe(item, speciesGroup) {
  if (!item) return false;
  if (item.speciesGroupId == null || String(item.speciesGroupId).trim() === '') return true;
  return normaliserArtsgruppeId(item.speciesGroupId) === normaliserArtsgruppeId(speciesGroup);
}

/**
 * Utvider genererTaleSoketermer() med bokmålsvarianter for vanlige nynorsk-/dialektlemmer
 * (f.eks. «raudrev» -> «rødrev», «kvitnos» -> «hvitnos») når søket går mot AO.
 *
 * @param {string} tekst
 * @returns {string[]}
 */
export function genererAoTaleSoketermer(tekst) {
  const basis = genererTaleSoketermer(tekst);
  const ut = [...basis];
  const sett = new Set(ut);

  for (const term of basis) {
    const bokmal = term
      .replace(/raud/g, 'rød')
      .replace(/kvit/g, 'hvit')
      .replace(/kross/g, 'kors')
      .replace(/vass/g, 'vann')
      .replace(/vatn/g, 'vann')
      .replace(/skau/g, 'skog')
      .replace(/grøn(?!n)/g, 'grønn')
      .replace(/ljos/g, 'lys');
    leggTilUnik(ut, sett, bokmal);
    if (term.endsWith('a') && term.length >= 5) {
      leggTilUnik(ut, sett, term.slice(0, -1));
      leggTilUnik(ut, sett, `${term.slice(0, -1)}e`);
    }
    if (bokmal.endsWith('a') && bokmal.length >= 5) {
      leggTilUnik(ut, sett, bokmal.slice(0, -1));
      leggTilUnik(ut, sett, `${bokmal.slice(0, -1)}e`);
    }
  }

  return ut;
}

function itemMatchTekster(item) {
  return [
    item.taxonName,
    item.nynorsk,
    item.nameNob,
    item.nameNno,
    item.scientificName,
    item.latin,
  ]
    .filter(Boolean)
    .map((x) => normaliserTekst(x));
}

function vurderTreffKvalitet(soketerm, item) {
  if (!item) return 0;
  const q = normaliserTekst(soketerm);
  const tekster = itemMatchTekster(item);
  if (tekster.some((tx) => tx === q)) return 3;
  if (tekster.some((tx) => tx.startsWith(q))) return 2;
  if (tekster.some((tx) => tx.includes(q))) return 1;
  return 0.5;
}

function erUnderartAktivert() {
  if (typeof document === 'undefined') return false;
  return Boolean(document.getElementById('include-subtaxa')?.checked);
}

function erUnderartItem(item) {
  if (!item) return false;
  return Boolean(
    item.isSub ||
    item.isSubspecies ||
    /,\s*underarten\s+/i.test(item.taxonName || '') ||
    /,\s*underarten\s+/i.test(item.nameNob || '') ||
    /,\s*underarten\s+/i.test(item.nameNno || '')
  );
}

function filtrerArterOgUnderarter(rawTreff, includeSubtaxa = true) {
  return (rawTreff || [])
    .filter((item) => item && !item.erGruppe && (includeSubtaxa || !erUnderartItem(item)))
    .map((item) => ({
      ...item,
      nameNno: item.nameNno ?? item.nynorsk,
      nameNob: item.nameNob ?? item.taxonName,
      source: 'offline',
    }));
}

/**
 * Hentar og hurtigbufrar heile arts- og underartslista for fugl ('8') til fuzzy-matching (Modus A).
 *
 * @param {'nb' | 'nn'} lang
 * @returns {Promise<Array<object>>}
 */
async function hentAlleArtTargets(lang) {
  if (typeof speciesOffline.loadOfflineSpecies !== 'function') {
    return [];
  }
  const rawList = await speciesOffline.loadOfflineSpecies();
  if (!Array.isArray(rawList) || rawList.length === 0) {
    return [];
  }
  if (cachedSpeciesTargets && cachedSpeciesLang === lang && cachedSpeciesRawRef === rawList) {
    return cachedSpeciesTargets;
  }
  cachedSpeciesTargets = buildAllSpeciesTargets(rawList, lang, { speciesGroupId: '8' });
  cachedSpeciesLang = lang;
  cachedSpeciesRawRef = rawList;
  return cachedSpeciesTargets;
}

/**
 * Hentar og hurtigbufrar heile den lokale artslista for ei spesifikk artsgruppe
 * (berre artar som høyrer til denne artsgruppa).
 *
 * @param {string} speciesGroup
 * @param {'nb' | 'nn'} lang
 * @param {string} [speciesFile]
 * @returns {Promise<Array<object>>}
 */
async function hentAlleArtTargetsForGruppe(speciesGroup, lang, speciesFile = undefined) {
  const gruppe = normaliserArtsgruppeId(speciesGroup);
  if (gruppe === '8') {
    return hentAlleArtTargets(lang);
  }
  if (typeof speciesOffline.loadOfflineGroupSpecies !== 'function') {
    return [];
  }
  const rawList = await speciesOffline.loadOfflineGroupSpecies(gruppe, speciesFile);
  if (!Array.isArray(rawList) || rawList.length === 0) {
    return [];
  }
  const cacheKey = `${gruppe}:${lang}:${speciesFile || ''}`;
  const cached = cachedGroupTargets.get(cacheKey);
  if (cached && cached.rawRef === rawList) {
    return cached.targets;
  }
  const built = buildAllSpeciesTargets(rawList, lang, { speciesGroupId: gruppe });
  if (built.length > 0) {
    cachedGroupTargets.set(cacheKey, { rawRef: rawList, targets: built });
  }
  return built;
}

/**
 * Returnerer dei vanlegaste artsnamna frå offline-lista til aktiv artsgruppe
 * for å fôra NB-Whisper sin kontekst-prompt utan lekkasje frå andre grupper.
 *
 * @param {string} speciesGroup
 * @param {'nb' | 'nn'} lang
 * @param {string} [speciesFile]
 * @param {number} [maxCount=50]
 * @returns {Promise<string[]>}
 */
async function hentOfflineGruppeSeedNavn(speciesGroup, lang, speciesFile = undefined, maxCount = 50) {
  const gruppe = normaliserArtsgruppeId(speciesGroup);
  if (gruppe === '8' || typeof speciesOffline.loadOfflineGroupSpecies !== 'function') {
    return [];
  }
  let rawList;
  try {
    rawList = await speciesOffline.loadOfflineGroupSpecies(gruppe, speciesFile);
  } catch {
    return [];
  }
  if (!Array.isArray(rawList) || rawList.length === 0) {
    return [];
  }

  const gyldige = rawList
    .filter((sp) => sp && !sp.erGruppe && stemmerMedArtsgruppe(sp, gruppe))
    .slice()
    .sort((a, b) => (Number(b.antallFunn) || 0) - (Number(a.antallFunn) || 0));

  const sett = new Set();
  const navn = [];
  const leggTil = (s) => {
    const ren = String(s || '').trim();
    if (!ren) return;
    const key = ren.toLowerCase();
    if (sett.has(key)) return;
    sett.add(key);
    navn.push(ren);
  };

  for (const sp of gyldige) {
    const foretrukket = lang === 'nn'
      ? (sp.nynorsk || sp.nameNno || sp.norwegian || sp.taxonName || sp.nameNob)
      : (sp.norwegian || sp.taxonName || sp.nameNob || sp.nynorsk || sp.nameNno);
    leggTil(foretrukket);
    if (navn.length >= maxCount) break;
  }

  // For små artsgrupper (t.d. amfibium/reptil) tek me òg med ev. alternativ målform
  if (navn.length < Math.min(maxCount, 40)) {
    for (const sp of gyldige) {
      const alternativ = lang === 'nn'
        ? (sp.norwegian || sp.taxonName || sp.nameNob)
        : (sp.nynorsk || sp.nameNno);
      leggTil(alternativ);
      if (navn.length >= maxCount) break;
    }
  }

  return navn;
}

function erAppOffline() {
  try {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
    if (typeof localStorage !== 'undefined') {
      if (localStorage.getItem('network_mode_v1') === 'offline') return true;
      if (localStorage.getItem('forceOfflineSpecies') === '1') return true;
    }
  } catch {
    // Ignorer miljø-/storage-feil
  }
  return false;
}

/**
 * Finner aktiv observasjonsmåned (1–12) fra #obs-date eller dagens dato.
 *
 * @returns {number}
 */
export function hentObservasjonsMaaned() {
  if (typeof document !== 'undefined') {
    const dateVal = document.getElementById('obs-date')?.value || '';
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateVal.trim());
    if (m) {
      const monthNum = Number(m[2]);
      if (monthNum >= 1 && monthNum <= 12) return monthNum;
    }
  }
  return new Date().getMonth() + 1;
}

/**
 * Matcher en transkripsjon mot lokal artsbase for fugl ('8'), mot aktiv
 * artsgruppes egne treff når `speciesGroup !== '8'`, eller på tvers av alle
 * avhuka artsgrupper når `options.speciesGroups` inneheld fleire grupper.
 *
 * @param {string} transcript
 * @param {'nb' | 'nn'} [userLanguage]
 * @param {{ includeSubtaxa?: boolean, month?: number | null | false, seasonalContext?: object, speciesGroup?: string, speciesGroups?: string[], searchFn?: Function, speciesFile?: string, groupMetaMap?: Map<string, object>, enabledSpeciesGroups?: Array<object>, fallbackMeta?: object | null }} [options]
 */
export async function finnBesteArtMedFuzzy(transcript, userLanguage = undefined, options = {}) {
  const lang = userLanguage || hentBrukerSprak();
  const includeSubtaxa = options.includeSubtaxa ?? erUnderartAktivert();
  if (Array.isArray(options.speciesGroups) && options.speciesGroups.length > 0) {
    const groups = normaliserArtsgruppeListe(options.speciesGroups, options.speciesGroup || '8');
    if (groups.length > 1) {
      const res = await sokArterForGrupper([transcript], groups, lang, {
        includeSubtaxa,
        month: options.month,
        seasonalContext: options.seasonalContext,
        searchFn: options.searchFn,
        preferredGroup: options.speciesGroup || groups[0],
        groupMetaMap: options.groupMetaMap,
        enabledSpeciesGroups: options.enabledSpeciesGroups,
        fallbackMeta: options.fallbackMeta,
      });
      return res.match || {
        transcript: cleanTranscriptText(transcript),
        normalizedTranscript: normaliserTekst(transcript),
        topMatch: null,
        candidates: [],
        autoSelect: false,
        requiresConfirmation: false,
        confidence: 0,
        month: null,
      };
    }
    options = { ...options, speciesGroup: groups[0] };
  }

  const speciesGroup = normaliserArtsgruppeId(options.speciesGroup || '8');
  if (speciesGroup !== '8') {
    const res = await sokArtForGruppe([transcript], speciesGroup, lang, {
      includeSubtaxa,
      searchFn: options.searchFn,
      speciesFile: options.speciesFile,
    });
    return res.match || {
      transcript: cleanTranscriptText(transcript),
      normalizedTranscript: normaliserTekst(transcript),
      topMatch: null,
      candidates: [],
      autoSelect: false,
      requiresConfirmation: false,
      confidence: 0,
      month: null,
    };
  }

  const month = options.month !== undefined ? options.month : hentObservasjonsMaaned();
  const seasonalContext = options.seasonalContext ?? (month ? readLocalSeasonalContext({ month }) : {});
  const targets = await hentAlleArtTargets(lang);
  if (targets.length > 0) {
    const baseMatch = matchSpeciesTranscript(transcript, targets, {
      lang,
      includeSubtaxa,
      month,
      seasonalContext,
      speciesGroup: '8',
    });
    return applyLearnedAliasMatches(transcript, baseMatch, targets, { taxonGroup: '8', lang });
  }
  // Fallback dersom loadOfflineSpecies ikke er tilgjengelig (f.eks. enkle tester)
  const fallback = await sokArtOgUnderartLokalt(transcript, lang, { includeSubtaxa });
  const items = fallback.treff || [];
  if (items.length === 0) {
    const emptyMatch = {
      transcript: String(transcript || '').trim(),
      normalizedTranscript: normaliserTekst(transcript),
      topMatch: null,
      candidates: [],
      autoSelect: false,
      requiresConfirmation: false,
      confidence: 0,
      month,
    };
    return applyLearnedAliasMatches(transcript, emptyMatch, [], { taxonGroup: '8', lang });
  }
  const baseMatch = matchSpeciesTranscript(transcript, items, {
    lang,
    includeSubtaxa,
    month,
    seasonalContext,
    speciesGroup: '8',
  });
  return applyLearnedAliasMatches(transcript, baseMatch, items, { taxonGroup: '8', lang });
}

/**
 * Søkjer etter artar innanfor ei spesifikk ikkje-fugl artsgruppe (aldri i fuglebasen).
 * Prøver først lokal fonetisk/fuzzy-matching mot offline-lista for aktuell artsgruppe,
 * slik at offline talesøk blir like robust som for fugl og aldri blandar inn andre grupper.
 *
 * @param {string|string[]} alternativer
 * @param {string} speciesGroup
 * @param {'nb'|'nn'} [userLanguage]
 * @param {{ includeSubtaxa?: boolean, searchFn?: Function, speciesFile?: string }} [options]
 */
export async function sokArtForGruppe(alternativer, speciesGroup, userLanguage = undefined, options = {}) {
  const gruppe = normaliserArtsgruppeId(speciesGroup);
  if (gruppe === '8') {
    const localRes = await sokArtOgUnderartLokalt(alternativer, userLanguage, { ...options, speciesGroup: '8' });
    return { ...localRes, source: 'offline', match: null };
  }

  const raaListe = (Array.isArray(alternativer) ? alternativer : [alternativer])
    .map((s) => normaliserTekst(s))
    .filter(Boolean);
  if (!raaListe.length) {
    return { query: '', treff: [], vistTekst: '', source: 'short', match: null };
  }

  const lang = userLanguage || hentBrukerSprak();
  const includeSubtaxa = options.includeSubtaxa ?? erUnderartAktivert();
  const hasCustomSearchFn = typeof options.searchFn === 'function';
  const searchFn = hasCustomSearchFn ? options.searchFn : sokArter;

  const artNokkel = (it) => (
    it?.taxonId != null
      ? `id:${it.taxonId}`
      : `name:${normaliserTekst(it?.taxonName || it?.nameNob || '')}`
  );

  // 1. Offline fuzzy-matching mot den lokale artslista til berre denne artsgruppa
  let hasOfflineListFromLocal = false;
  if (!hasCustomSearchFn && typeof speciesOffline.loadOfflineGroupSpecies === 'function') {
    const groupTargets = await hentAlleArtTargetsForGruppe(gruppe, lang, options.speciesFile);
    if (groupTargets.length > 0) {
      hasOfflineListFromLocal = true;
      let bestMatch = null;
      let bestAlt = raaListe[0];

      for (const alt of raaListe.slice(0, 3)) {
        const rawCandMatch = matchSpeciesTranscript(alt, groupTargets, {
          lang,
          includeSubtaxa,
          month: false,
          seasonalContext: {},
          speciesGroup: gruppe,
          alwaysPickBest: false,
          minScore: 0.45,
        });
        const candMatch = applyLearnedAliasMatches(alt, rawCandMatch, groupTargets, { taxonGroup: gruppe, lang });
        const candTop = candMatch.topMatch?.score ?? -1;
        const bestTop = bestMatch?.topMatch?.score ?? -1;
        if (!bestMatch || candTop > bestTop) {
          bestMatch = candMatch;
          bestAlt = alt;
        }
        if (candMatch.autoSelect) break;
      }

      if (bestMatch && bestMatch.candidates.length > 0) {
        const settOrdnet = new Set();
        const ordnet = [];
        for (const cand of bestMatch.candidates) {
          const item = cand?.item;
          if (!item || !stemmerMedArtsgruppe(item, gruppe)) continue;
          const k = artNokkel(item);
          if (settOrdnet.has(k)) continue;
          settOrdnet.add(k);
          ordnet.push(item);
        }
        if (ordnet.length > 0) {
          return {
            query: bestAlt,
            treff: ordnet,
            vistTekst: raaListe[0],
            source: 'offline',
            hasOfflineList: true,
            match: bestMatch,
          };
        }
      }

      // Offline utan treff i artsgruppa si lokale liste: ikkje prøv nettverk eller andre grupper
      if (erAppOffline()) {
        return {
          query: raaListe[0],
          treff: [],
          vistTekst: raaListe[0],
          source: 'offline_empty',
          hasOfflineList: true,
          match: bestMatch || {
            transcript: cleanTranscriptText(raaListe[0]),
            normalizedTranscript: normaliserTekst(raaListe[0]),
            topMatch: null,
            candidates: [],
            autoSelect: false,
            requiresConfirmation: false,
            confidence: 0,
            month: null,
          },
        };
      }
    }
  }

  // 2. Fallback til searchFn / AO-søk (når på nett, manglande lokal liste, eller injisert søkjefunksjon i test)
  const sporsmaal = [];
  const viste = new Set();
  for (const alt of raaListe) {
    for (const v of genererAoTaleSoketermer(alt)) {
      if (v.length < 2 || viste.has(v)) continue;
      viste.add(v);
      sporsmaal.push(v);
      if (sporsmaal.length >= 5) break;
    }
    if (sporsmaal.length >= 5) break;
  }

  if (sporsmaal.length === 0) {
    return {
      query: raaListe[0],
      treff: [],
      vistTekst: raaListe[0],
      source: 'short',
      hasOfflineList: hasOfflineListFromLocal,
      match: null,
    };
  }

  const samlet = [];
  const settId = new Set();
  let lastSource = 'ao';
  let lastHasOfflineList = hasOfflineListFromLocal;
  let bestQuery = sporsmaal[0];

  for (const term of sporsmaal) {
    const res = await searchFn(term, {
      includeSubtaxa,
      speciesGroup: gruppe,
      userLanguage: lang,
      speciesFile: options.speciesFile,
    });
    if (res?.source) lastSource = res.source;
    if (res?.hasOfflineList !== undefined) {
      lastHasOfflineList = Boolean(res.hasOfflineList) || lastHasOfflineList;
    }
    const rawItems = Array.isArray(res?.results) ? res.results : [];
    const gyldige = rawItems.filter(
      (item) => item && !item.erGruppe && stemmerMedArtsgruppe(item, gruppe) && (includeSubtaxa || !erUnderartItem(item))
    );
    if (gyldige.length > 0 && samlet.length === 0) {
      bestQuery = term;
    }
    for (const item of gyldige) {
      const key = artNokkel(item);
      if (settId.has(key)) continue;
      settId.add(key);
      samlet.push(item);
    }
    if (lastSource === 'offline_empty' || lastSource === 'non_bird_error') break;
    if (samlet.some((it) => vurderTreffKvalitet(term, it) >= 3)) {
      bestQuery = term;
      break;
    }
  }

  const baseMatch = samlet.length > 0
    ? matchSpeciesTranscript(raaListe[0], samlet, {
        lang,
        includeSubtaxa,
        month: false,
        seasonalContext: {},
        speciesGroup: gruppe,
        alwaysPickBest: false,
      })
    : {
        transcript: cleanTranscriptText(raaListe[0]),
        normalizedTranscript: normaliserTekst(raaListe[0]),
        topMatch: null,
        candidates: [],
        autoSelect: false,
        requiresConfirmation: false,
        confidence: 0,
        month: null,
      };
  const match = applyLearnedAliasMatches(raaListe[0], baseMatch, samlet, { taxonGroup: gruppe, lang });

  const settOrdnet = new Set();
  const ordnet = [];
  for (const candItem of match.candidates.map((c) => c.item).filter(Boolean)) {
    const k = artNokkel(candItem);
    if (!settOrdnet.has(k)) {
      settOrdnet.add(k);
      ordnet.push(candItem);
    }
  }
  for (const it of samlet) {
    const k = artNokkel(it);
    if (!settOrdnet.has(k)) {
      settOrdnet.add(k);
      ordnet.push(it);
    }
  }

  return {
    query: bestQuery,
    treff: ordnet,
    vistTekst: raaListe[0],
    source: samlet.length > 0 ? (lastSource === 'offline' ? 'offline' : 'ao') : lastSource,
    hasOfflineList: lastHasOfflineList,
    match,
  };
}

/**
 * Søkjer på tvers av alle avhuka artsgrupper i talesøk (t.d. pattedyr + karplantar + fuglar).
 * Kvar gruppe blir matcha mot si eiga lokale artsliste med gruppespesifikk dialektnormalisering
 * og talelæring før kandidatane blir slått saman, rangerte og merkte med gruppeikon.
 *
 * @param {string|string[]} alternativer
 * @param {string[]} speciesGroups
 * @param {'nb'|'nn'} [userLanguage]
 * @param {{ includeSubtaxa?: boolean, month?: number | null | false, seasonalContext?: object, searchFn?: Function, preferredGroup?: string, speciesGroup?: string, groupMetaMap?: Map<string, object>, enabledSpeciesGroups?: Array<object>, fallbackMeta?: object | null }} [options]
 */
export async function sokArterForGrupper(alternativer, speciesGroups, userLanguage = undefined, options = {}) {
  const groups = normaliserArtsgruppeListe(speciesGroups, options.preferredGroup || options.speciesGroup || '8');
  if (groups.length === 1) {
    const singleGroup = groups[0];
    const singleMeta = finnArtsgruppeMetaFraKjelder(singleGroup, options);
    const singleRes = await sokArtForGruppe(alternativer, singleGroup, userLanguage, {
      ...options,
      speciesFile: options.speciesFile || singleMeta?.speciesFile,
    });
    return { ...singleRes, multiGroup: false };
  }

  const raaListe = (Array.isArray(alternativer) ? alternativer : [alternativer])
    .map((s) => normaliserTekst(s))
    .filter(Boolean);
  if (!raaListe.length) {
    return { query: '', treff: [], vistTekst: '', source: 'short', hasOfflineList: false, match: null, multiGroup: true };
  }

  const lang = userLanguage || hentBrukerSprak();
  const includeSubtaxa = options.includeSubtaxa ?? erUnderartAktivert();
  const preferredGroup = normaliserArtsgruppeId(options.preferredGroup || options.speciesGroup || groups[0]);
  const hasCustomSearchFn = typeof options.searchFn === 'function';
  const monthForBirds = options.month !== undefined ? options.month : hentObservasjonsMaaned();
  const seasonalContextForBirds = options.seasonalContext ?? (monthForBirds ? readLocalSeasonalContext({ month: monthForBirds }) : {});

  // Pass 1: Match kvar avhuka gruppe lokalt/offline parallelt (ingen nettverkskall så lenge offline-lister finst)
  const pass1Results = await Promise.all(groups.map(async (gid) => {
    const meta = finnArtsgruppeMetaFraKjelder(gid, options);

    if (gid === '8') {
      const birdTargets = await hentAlleArtTargets(lang);
      if (birdTargets.length > 0) {
        let bestMatch = null;
        let bestAlt = raaListe[0];
        for (const alt of raaListe.slice(0, 3)) {
          const rawCand = matchSpeciesTranscript(alt, birdTargets, {
            lang,
            includeSubtaxa,
            month: monthForBirds,
            seasonalContext: seasonalContextForBirds,
            speciesGroup: '8',
            alwaysPickBest: false,
            minScore: 0.45,
          });
          const candMatch = applyLearnedAliasMatches(alt, rawCand, birdTargets, { taxonGroup: '8', lang });
          if (!bestMatch || (candMatch.topMatch?.score ?? -1) > (bestMatch.topMatch?.score ?? -1)) {
            bestMatch = candMatch;
            bestAlt = alt;
          }
          if (candMatch.autoSelect) break;
        }
        return {
          groupId: '8',
          meta,
          match: bestMatch,
          bestAlt,
          hasOfflineList: true,
          source: 'offline',
          needsRemoteFallback: false,
        };
      }

      // Fallback når loadOfflineSpecies er tom (t.d. enkle Web Speech-testar med berre searchOfflineSpecies)
      const localRes = await sokArtOgUnderartLokalt(raaListe, lang, { includeSubtaxa, speciesGroup: '8' });
      const items = localRes.treff || [];
      const fallbackMatch = items.length > 0
        ? applyLearnedAliasMatches(
            localRes.vistTekst || raaListe[0],
            matchSpeciesTranscript(localRes.vistTekst || raaListe[0], items, {
              lang,
              includeSubtaxa,
              month: false,
              seasonalContext: {},
              speciesGroup: '8',
              alwaysPickBest: true,
              minScore: 0,
              maxCandidates: Math.max(8, items.length),
            }),
            items,
            { taxonGroup: '8', lang }
          )
        : null;
      return {
        groupId: '8',
        meta,
        match: fallbackMatch,
        bestAlt: localRes.query || raaListe[0],
        hasOfflineList: true,
        source: 'offline',
        needsRemoteFallback: false,
      };
    }

    if (!hasCustomSearchFn && typeof speciesOffline.loadOfflineGroupSpecies === 'function') {
      const groupTargets = await hentAlleArtTargetsForGruppe(gid, lang, meta?.speciesFile);
      if (groupTargets.length > 0) {
        let bestMatch = null;
        let bestAlt = raaListe[0];
        for (const alt of raaListe.slice(0, 3)) {
          const rawCand = matchSpeciesTranscript(alt, groupTargets, {
            lang,
            includeSubtaxa,
            month: false,
            seasonalContext: {},
            speciesGroup: gid,
            alwaysPickBest: false,
            minScore: 0.45,
          });
          const candMatch = applyLearnedAliasMatches(alt, rawCand, groupTargets, { taxonGroup: gid, lang });
          if (!bestMatch || (candMatch.topMatch?.score ?? -1) > (bestMatch.topMatch?.score ?? -1)) {
            bestMatch = candMatch;
            bestAlt = alt;
          }
          if (candMatch.autoSelect) break;
        }
        return {
          groupId: gid,
          meta,
          match: bestMatch,
          bestAlt,
          hasOfflineList: true,
          source: 'offline',
          needsRemoteFallback: false,
        };
      }
    }

    return {
      groupId: gid,
      meta,
      match: null,
      bestAlt: raaListe[0],
      hasOfflineList: false,
      source: 'offline_empty',
      needsRemoteFallback: true,
    };
  }));

  const anyPass1Hit = pass1Results.some((r) => (r.match?.candidates?.length || 0) > 0);
  const isOffline = erAppOffline();

  // Pass 2: Berre spør eksternt/custom searchFn for ikkje-fugl-grupper når searchFn er injisert,
  // lokal liste manglar, eller ingen valde grupper gav lokalt treff medan me er på nett.
  const finalResults = await Promise.all(pass1Results.map(async (entry) => {
    if (entry.groupId === '8') return entry;
    const shouldRunRemote = hasCustomSearchFn ||
      (entry.needsRemoteFallback && !isOffline) ||
      (!anyPass1Hit && !isOffline);
    if (!shouldRunRemote) return entry;

    const remoteRes = await sokArtForGruppe(raaListe, entry.groupId, lang, {
      includeSubtaxa,
      searchFn: options.searchFn,
      speciesFile: entry.meta?.speciesFile,
    });
    return {
      ...entry,
      match: remoteRes.match,
      bestAlt: remoteRes.query || entry.bestAlt,
      hasOfflineList: Boolean(remoteRes.hasOfflineList) || entry.hasOfflineList,
      source: remoteRes.source || entry.source,
    };
  }));

  // Merk alle kandidatar med artsgruppe-ID og gruppeikon slik at resultatlista viser rett ikon
  // og val av art frå ei anna gruppe automatisk byter aktiv artsgruppe i skjemaet.
  const taggedEntries = finalResults.map((entry) => {
    const rawCands = Array.isArray(entry.match?.candidates) ? entry.match.candidates : [];
    const taggedCands = rawCands
      .filter((c) => c?.item)
      .map((c) => ({
        ...c,
        speciesGroupId: entry.groupId,
        item: tagMultiGroupItem(c.item, entry.groupId, entry.meta, lang),
      }));
    return {
      groupId: entry.groupId,
      meta: entry.meta,
      source: entry.source,
      hasOfflineList: entry.hasOfflineList,
      bestAlt: entry.bestAlt,
      match: entry.match
        ? {
            ...entry.match,
            candidates: taggedCands,
            topMatch: taggedCands[0] || null,
          }
        : null,
    };
  });

  const bestGroupEntry = taggedEntries.reduce((best, cur) => {
    const curScore = cur.match?.topMatch?.score ?? -1;
    const bestScore = best?.match?.topMatch?.score ?? -1;
    return curScore > bestScore ? cur : best;
  }, null);
  const queryUsed = bestGroupEntry?.bestAlt || raaListe[0];

  const combined = kombinerFlergruppeMatcher(raaListe[0], taggedEntries, {
    maxCandidates: 12,
    preferredGroup,
  });
  const treff = combined.candidates.map((c) => c.item).filter(Boolean);
  const anyHasOfflineList = taggedEntries.some((e) => e.hasOfflineList);
  const anyRemoteHit = taggedEntries.some((e) => (e.match?.candidates?.length || 0) > 0 && e.source === 'ao');

  let source = 'offline';
  if (treff.length > 0) {
    source = anyRemoteHit ? 'ao' : 'offline';
  } else if (isOffline || anyHasOfflineList) {
    source = 'offline_empty';
  } else {
    source = taggedEntries.find((e) => e.source && e.source !== 'offline')?.source || 'ao';
  }

  return {
    query: queryUsed,
    treff,
    vistTekst: raaListe[0],
    source,
    hasOfflineList: anyHasOfflineList,
    match: combined,
    multiGroup: true,
  };
}

/**
 * Søker lokalt i offline-artslista (arter og eventuelt underarter, aldri grupper)
 * basert på ett eller flere gjenkjente talealternativer.
 * Hvis `options.speciesGroups` inneheld fleire grupper, søkjer me på tvers av desse.
 * Hvis `options.speciesGroup` er satt til noe annet enn '8' (fugl), delegeres søket til sokArtForGruppe().
 *
 * @param {string|string[]} alternativer
 * @param {string} [userLanguage]
 * @param {{ includeSubtaxa?: boolean, speciesGroup?: string, speciesGroups?: string[], searchFn?: Function }} [options]
 * @returns {Promise<{query: string, treff: Array<object>, vistTekst: string}>}
 */
export async function sokArtOgUnderartLokalt(alternativer, userLanguage = undefined, options = {}) {
  if (Array.isArray(options.speciesGroups) && options.speciesGroups.length > 0) {
    const groups = normaliserArtsgruppeListe(options.speciesGroups, options.speciesGroup || '8');
    if (groups.length > 1) {
      const res = await sokArterForGrupper(alternativer, groups, userLanguage, options);
      return { query: res.query, treff: res.treff, vistTekst: res.vistTekst };
    }
    options = { ...options, speciesGroup: groups[0] };
  }

  const speciesGroup = normaliserArtsgruppeId(options.speciesGroup || '8');
  if (speciesGroup !== '8') {
    const res = await sokArtForGruppe(alternativer, speciesGroup, userLanguage, options);
    return { query: res.query, treff: res.treff, vistTekst: res.vistTekst };
  }

  const raaListe = (Array.isArray(alternativer) ? alternativer : [alternativer])
    .map((s) => normaliserTekst(s))
    .filter(Boolean);
  if (!raaListe.length) {
    return { query: '', treff: [], vistTekst: '' };
  }

  const lang = userLanguage || hentBrukerSprak();
  const includeSubtaxa = options.includeSubtaxa ?? erUnderartAktivert();
  const searchOfflineSpecies = speciesOffline.searchOfflineSpecies;
  const viste = new Set();
  let beste = null;

  for (const alt of raaListe) {
    const varianter = genererTaleSoketermer(alt);
    for (let i = 0; i < varianter.length; i += 1) {
      const variant = varianter[i];
      if (viste.has(variant)) continue;
      viste.add(variant);

      const treff = typeof searchOfflineSpecies === 'function'
        ? filtrerArterOgUnderarter(await searchOfflineSpecies(variant, includeSubtaxa, lang), includeSubtaxa)
        : [];
      if (treff.length > 0) {
        const kvalitet = vurderTreffKvalitet(variant, treff[0]);
        const rang = kvalitet * 100 - i;
        if (!beste || rang > beste.rang) {
          beste = { query: variant, treff, vistTekst: alt, rang };
        }
        if (kvalitet >= 3) {
          return { query: beste.query, treff: beste.treff, vistTekst: beste.vistTekst };
        }
      }
    }

    // Flerords-underart uten komma/«underarten» (f.eks. «rødvingetrost coburni») — kun når underarter er aktivert:
    if (includeSubtaxa) {
      const ord = alt.replace(/^(?:en|ei|et|ein)\s+/i, '').split(' ').filter(Boolean);
      if (ord.length >= 2) {
        const kjerneOrd = ord.filter((w) => w !== 'underarten' && w !== 'underart' && w !== 'ssp');
        if (kjerneOrd.length >= 2 && typeof searchOfflineSpecies === 'function') {
          const hovedTreff = filtrerArterOgUnderarter(await searchOfflineSpecies(kjerneOrd[0], true, lang), true);
          const filtrert = hovedTreff.filter((item) => {
            const samlet = itemMatchTekster(item).join(' ');
            return kjerneOrd.every((w) => samlet.includes(w));
          });
          if (filtrert.length > 0) {
            const rang = 280;
            if (!beste || rang > beste.rang) {
              beste = { query: kjerneOrd.join(' '), treff: filtrert, vistTekst: alt, rang };
            }
          }
        }
      }
    }
  }

  if (beste) {
    return { query: beste.query, treff: beste.treff, vistTekst: beste.vistTekst };
  }

  return { query: raaListe[0], treff: [], vistTekst: raaListe[0] };
}

/**
 * Kartlegger feilkode fra AudioRecorderError til lokalisert brukermelding.
 *
 * @param {unknown} err
 * @returns {string}
 */
function feilmeldingForOpptak(err) {
  const code = err instanceof AudioRecorderError ? err.code : err?.code;
  switch (code) {
    case 'permission_denied':
      return t('tale.no_mic_access');
    case 'no_microphone':
      return t('tale.no_microphone');
    case 'too_short':
      return t('tale.too_short');
    case 'silence':
      return t('tale.heard_nothing');
    case 'bluetooth_silence':
      return t('tale.bluetooth_silence');
    case 'dead_stream':
      return t('tale.dead_stream');
    case 'decode_failed':
      return err?.message || t('tale.failed');
    case 'unsupported':
      return t('tale.unsupported');
    default:
      return err?.message ? String(err.message) : t('tale.failed');
  }
}

/**
 * @param {object} ctx
 * @param {object} ctx.state                     appState
 * @param {object} ctx.dom                       dom
 * @param {()=>void} [ctx.visResultater]         renderResults(appState, dom)
 * @param {()=>void} [ctx.oppdaterSkjema]        updateSectionStates
 * @param {()=>void} [ctx.visListe]             doRenderObservations
 * @param {()=>void} [ctx.lagreListe]           saveState
 * @param {()=>void} [ctx.registrerObservasjon] commitFromActivity
 * @param {(msg: string, opts?: object)=>void} [ctx.varsle] showToast
 * @param {(item: object)=>void} [ctx.velgArt]   velg art direkte ved høy treffsikkerhet / hurtigvalg
 * @param {(site: object)=>void} [ctx.velgLokalitet] velg lokalitet direkte
 * @param {()=>string} [ctx.getSpeciesGroup] returnerer aktiv artsgruppe-ID ('8', '11', ...)
 * @param {()=>string[]} [ctx.getSpeciesGroups] returnerer alle avhuka artsgruppe-ID-ar ved fleirval
 * @param {()=>object|null} [ctx.speciesGroupMeta] returnerer aktiv artsgruppes metadata fra index.json
 * @param {(term: string, opts?: object)=>Promise<object>} [ctx.sokGruppeArter] valgfri artssøk-funksjon for ikke-fugl
 * @param {()=>Promise<Array<object>>|Array<object>} [ctx.hentLokaliteter] aktive/lagrede lokaliteter for Modus B
 */
export function initTale(ctx) {
  const knapper = Array.from(document.querySelectorAll('.tale-knapp'));
  const boble = document.getElementById('tale-boble');
  if (!knapper.length) return;

  if (aktivTaleCtrl) {
    aktivTaleCtrl.abort();
  }
  aktivTaleCtrl = typeof AbortController === 'function' ? new AbortController() : null;
  const signal = aktivTaleCtrl?.signal;
  const sigOpts = signal ? { signal } : undefined;

  // Flytt boblen ut i <body>: .card har backdrop-filter (mørkt tema), og da
  // blir kortet referansen for position: fixed.
  if (boble) document.body.appendChild(boble);

  const SpeechRec = typeof window !== 'undefined'
    ? (window.SpeechRecognition || window.webkitSpeechRecognition || null)
    : null;

  const POST_ROLL_MS = Number.isFinite(ctx?.postRollMs) ? Math.max(0, ctx.postRollMs) : 350;

  let aktivKnapp = knapper[0];
  let aktivFelt = aktivKnapp?.dataset?.taleFelt || 'art';
  let aktivGjenkjenning = null;
  let stoppTimer = null;
  let postRollTimer = null;
  let whisperOpptakPaagaar = false;
  let whisperStartPending = false;
  let whisperPostRollPending = false;
  let whisperTenker = false;
  let pointerDownAt = 0;
  let pendingReleaseAction = null;
  let ignorerKlikkTil = 0;
  let lastVoiceSpeciesContext = null;
  let voiceSearchSeq = 0;
  let suppressNextLearning = false;
  let taleCleanedUp = false;
  let liveLevelFillEl = null;
  let liveLevelTrackEl = null;
  let liveLevelDotEl = null;
  let liveMicHintEl = null;

  initSpeechLearningSync();

  const clearVoiceLearningContext = () => {
    lastVoiceSpeciesContext = null;
  };

  const hentArtslisteForGruppe = (gruppe) => {
    if (gruppe === '8') {
      return Array.isArray(cachedSpeciesRawRef) ? cachedSpeciesRawRef : [];
    }
    for (const [k, v] of cachedGroupTargets.entries()) {
      if (k.startsWith(`${gruppe}:`) && Array.isArray(v?.rawRef)) {
        return v.rawRef;
      }
    }
    return [];
  };

  const registrerValgtArtFraTale = (species, taleSearchId = null) => {
    if (suppressNextLearning || !species || !lastVoiceSpeciesContext) return;
    if (taleSearchId == null || taleSearchId !== lastVoiceSpeciesContext.searchId) {
      lastVoiceSpeciesContext = null;
      return;
    }
    if ((Date.now() - lastVoiceSpeciesContext.timestamp) > 60000) {
      lastVoiceSpeciesContext = null;
      return;
    }
    const ctxSnapshot = lastVoiceSpeciesContext;
    lastVoiceSpeciesContext = null;
    const targetGroup = normaliserArtsgruppeId(species?.speciesGroupId || ctxSnapshot.speciesGroup);
    recordLearnedSpeciesPair({
      rawText: ctxSnapshot.rawSpeciesQuery,
      species,
      taxonGroup: targetGroup,
      model: ctxSnapshot.model,
      speciesList: hentArtslisteForGruppe(targetGroup),
      displayName: speciesDisplayName(species),
    });
  };

  // Berre gjenkjende artar som blir aktivt stadfesta ved trykk på art i resultatlista
  // frå talesøk skal leggjast inn i den sjølvlærande ordlista.
  document.addEventListener('species:selected', (e) => {
    if (suppressNextLearning) return;
    const detail = e?.detail || {};
    if (!detail.confirmedFromList || !detail.fromVoiceSearch) {
      clearVoiceLearningContext();
      return;
    }
    registrerValgtArtFraTale(detail.species, detail.taleSearchId);
  }, sigOpts);

  if (ctx?.dom?.input && typeof ctx.dom.input.addEventListener === 'function') {
    ctx.dom.input.addEventListener('input', clearVoiceLearningContext, sigOpts);
  }

  const recorder = createAudioRecorder({
    maxDurationSec: MAKS_SEK,
    onLevel: (info) => {
      if (!whisperOpptakPaagaar) return;
      oppdaterLydNivaa(info);
    },
    onDeviceFallback: ({ toLabel } = {}) => {
      if (!whisperOpptakPaagaar) return;
      const hint = toLabel
        ? t('tale.mic_fallback_switched_named', { navn: toLabel })
        : t('tale.mic_fallback_switched');
      if (liveMicHintEl) {
        liveMicHintEl.textContent = hint;
        liveMicHintEl.hidden = false;
        plasserBoble();
      }
    },
    onDeadStream: (err) => {
      clearPostRollTimer();
      detachPointerEndListeners();
      pointerDownAt = 0;
      pendingReleaseAction = null;
      whisperStartPending = false;
      whisperOpptakPaagaar = false;
      whisperPostRollPending = false;
      whisperTenker = false;
      settTilstand('klar');
      const errMsg = err?.code ? `${err.code}: ${err.message || ''}` : (err?.message || 'dead_stream');
      writeLastRecordingDiagnostics({
        ...(err?.diag && typeof err.diag === 'object' ? err.diag : {}),
        error: errMsg,
      });
      console.warn('[Kryss Tale] Daud lydstraum oppdaga:', errMsg, err?.diag || '');
      visBoble(feilmeldingForOpptak(err), true, 8000);
    },
    onAutoStop: (resultPromise) => {
      void behandleWhisperResultat(resultPromise, aktivFelt);
    },
  });

  // På som standard; kan slås av øverst i Innstillinger (taleKommandoer_v1 = '0')
  const visKnapper = () => {
    let paa = true;
    try { paa = localStorage.getItem('taleKommandoer_v1') !== '0'; } catch { /* */ }
    for (const knapp of knapper) {
      knapp.hidden = !paa;
      knapp.closest('.tale-felt-wrap')?.classList.toggle('har-tale-knapp', paa);
    }
    if (!paa && boble) boble.hidden = true;
  };
  visKnapper();
  window.addEventListener('pageshow', visKnapper, sigOpts);
  window.addEventListener('storage', (e) => {
    if (e.key === 'taleKommandoer_v1') visKnapper();
  }, sigOpts);

  function finnSynligKnapp(foretrukket) {
    const harBoks = (el) => {
      const r = el?.getBoundingClientRect?.();
      return !!(r && (r.width > 0 || r.height > 0));
    };
    if (foretrukket && !foretrukket.hidden && harBoks(foretrukket)) return foretrukket;
    return knapper.find((k) => !k.hidden && harBoks(k)) || null;
  }

  function plasserBoble() {
    if (!boble || boble.hidden) return;
    const margin = 12;
    const vv = window.visualViewport;
    const vw = Math.round(vv?.width || window.innerWidth || document.documentElement?.clientWidth || 375);
    const vh = Math.round(vv?.height || window.innerHeight || document.documentElement?.clientHeight || 667);
    const offsetTop = Math.round(vv?.offsetTop || 0);
    const offsetLeft = Math.round(vv?.offsetLeft || 0);

    boble.style.maxWidth = `${Math.max(160, Math.min(340, vw - margin * 2))}px`;
    boble.style.maxHeight = `${Math.max(120, vh - margin * 2)}px`;

    const anker = finnSynligKnapp(aktivKnapp);
    if (!anker) {
      boble.style.top = `${offsetTop + margin + 44}px`;
      boble.style.left = 'auto';
      boble.style.right = `${margin}px`;
      return;
    }

    const rect = anker.getBoundingClientRect();
    const bobleRect = boble.getBoundingClientRect();
    const bobleW = Math.round(bobleRect.width || boble.offsetWidth || 0);
    const bobleH = Math.round(bobleRect.height || boble.offsetHeight || 0);

    // Foretrekk under knappen; flytt over knappen hvis det ikke er plass under
    let top = Math.round(rect.bottom + 8);
    if (bobleH > 0 && top + bobleH > offsetTop + vh - margin) {
      const overTop = Math.round(rect.top - bobleH - 8);
      if (overTop >= offsetTop + margin) {
        top = overTop;
      } else {
        top = Math.max(offsetTop + margin, offsetTop + vh - bobleH - margin);
      }
    }
    const maxTop = Math.max(offsetTop + margin, offsetTop + vh - bobleH - margin);
    top = Math.max(offsetTop + margin, Math.min(top, maxTop));

    // Juster horisontalt slik at boblen aldri stikker utenfor venstre eller høyre skjermkant
    const minLeft = offsetLeft + margin;
    const maxLeft = Math.max(minLeft, offsetLeft + vw - bobleW - margin);
    const rawLeft = bobleW > 0 ? Math.round(rect.right - bobleW) : minLeft;
    const left = Math.max(minLeft, Math.min(rawLeft, maxLeft));

    boble.style.top = `${top}px`;
    boble.style.left = `${left}px`;
    boble.style.right = 'auto';
  }
  window.addEventListener('scroll', plasserBoble, signal ? { passive: true, signal } : { passive: true });
  window.addEventListener('resize', plasserBoble, sigOpts);
  window.visualViewport?.addEventListener('resize', plasserBoble, sigOpts);
  window.visualViewport?.addEventListener('scroll', plasserBoble, sigOpts);

  function nullstillNivaaIndikator() {
    liveLevelFillEl = null;
    liveLevelTrackEl = null;
    liveLevelDotEl = null;
    liveMicHintEl = null;
  }

  function oppdaterLydNivaa({ rms = 0, peak = 0, level = 0, deviceLabel = '' } = {}) {
    const clamped = Number.isFinite(level) ? Math.max(0, Math.min(1, level)) : 0;
    const pct = Math.round(clamped * 100);
    const harLyd = pct >= 4;

    if (liveLevelFillEl) {
      liveLevelFillEl.style.width = `${pct}%`;
      liveLevelFillEl.classList.toggle('har-lyd', harLyd);
    }
    if (liveLevelTrackEl) {
      liveLevelTrackEl.dataset.audioLevel = String(pct);
    }
    if (liveLevelDotEl) {
      liveLevelDotEl.classList.toggle('har-lyd', harLyd);
    }
    if (aktivKnapp) {
      aktivKnapp.style.setProperty('--tale-level', clamped.toFixed(3));
    }
    document.dispatchEvent(new CustomEvent('tale:level', {
      detail: { rms, peak, level: clamped, pct, deviceLabel },
    }));
  }

  function skjulBoble() {
    if (!boble) return;
    clearTimeout(boble._t);
    boble.hidden = true;
    boble.classList.remove('har-kandidater', 'feil', 'er-opptak');
    nullstillNivaaIndikator();
  }

  document.addEventListener('tale:skjul-forslag', () => {
    clearVoiceLearningContext();
    skjulBoble();
  }, sigOpts);
  document.addEventListener('observation:committed', () => {
    clearVoiceLearningContext();
    skjulBoble();
  }, sigOpts);
  document.addEventListener('pointerdown', (e) => {
    if (!boble || boble.hidden || !boble.classList.contains('har-kandidater')) return;
    const target = e.target;
    if (target && (boble.contains(target) || target.closest?.('.tale-knapp, [data-felt-nav="snakk"]'))) return;
    skjulBoble();
  }, signal ? { capture: true, signal } : { capture: true });

  /**
   * Viser ren tekstmelding i tale-boblen.
   */
  function visBoble(tekst, feil = false, varighetMs = undefined) {
    if (!boble) return;
    nullstillNivaaIndikator();
    boble.innerHTML = '';
    boble.textContent = tekst;
    boble.classList.toggle('feil', feil);
    boble.classList.remove('har-kandidater', 'er-opptak');
    boble.hidden = !tekst;
    if (tekst) plasserBoble();
    clearTimeout(boble._t);
    if (tekst && varighetMs !== 0) {
      const ms = varighetMs ?? (feil ? 6000 : 3500);
      boble._t = setTimeout(() => { boble.hidden = true; }, ms);
    }
  }

  /**
   * Viser opptaksboble med sanntids lydnivåindikator kopla til faktisk RMS frå mikrofonen.
   */
  function visOpptakBoble(tekst, subtekst = '') {
    if (!boble) return;
    nullstillNivaaIndikator();
    boble.innerHTML = '';
    boble.classList.remove('feil', 'har-kandidater');
    boble.classList.add('er-opptak');

    const wrap = document.createElement('div');
    wrap.className = 'tale-opptak-wrap';

    const textEl = document.createElement('div');
    textEl.className = 'tale-opptak-tekst';
    textEl.textContent = tekst;
    wrap.appendChild(textEl);

    const meterRow = document.createElement('div');
    meterRow.className = 'tale-niva-rad';
    meterRow.setAttribute('aria-hidden', 'true');

    const dotEl = document.createElement('span');
    dotEl.className = 'tale-niva-prikk';
    meterRow.appendChild(dotEl);

    const trackEl = document.createElement('div');
    trackEl.className = 'tale-niva-spor';
    trackEl.dataset.audioLevel = '0';

    const fillEl = document.createElement('div');
    fillEl.className = 'tale-niva-fyll';
    fillEl.style.width = '0%';
    trackEl.appendChild(fillEl);
    meterRow.appendChild(trackEl);
    wrap.appendChild(meterRow);

    const hintEl = document.createElement('div');
    hintEl.className = 'tale-opptak-subtekst';
    hintEl.textContent = subtekst;
    hintEl.hidden = !subtekst;
    wrap.appendChild(hintEl);

    boble.appendChild(wrap);
    boble.hidden = false;
    liveLevelFillEl = fillEl;
    liveLevelTrackEl = trackEl;
    liveLevelDotEl = dotEl;
    liveMicHintEl = hintEl;

    plasserBoble();
    clearTimeout(boble._t);
  }

  /**
   * Viser tale-boble med trykkbare kandidatknapper (ved usikkerhet eller alternative treff).
   *
   * @param {string} overskrift
   * @param {Array<{ label: string, subtitle?: string, confidence: number, item: object }>} kandidater
   * @param {(kandidat: object) => void} onVelg
   * @param {number} [varighetMs=12000]
   */
  function visKandidatBoble(overskrift, kandidater, onVelg, varighetMs = 12000) {
    if (!boble) return;
    nullstillNivaaIndikator();
    boble.innerHTML = '';
    boble.classList.remove('feil', 'er-opptak');
    boble.classList.add('har-kandidater');

    const titleEl = document.createElement('div');
    titleEl.className = 'tale-boble-tittel';
    titleEl.textContent = overskrift;
    boble.appendChild(titleEl);

    const listEl = document.createElement('div');
    listEl.className = 'tale-kandidater';

    for (const kand of kandidater) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tale-kandidat-btn';

      const nameSpan = document.createElement('span');
      nameSpan.className = 'tale-kandidat-navn';
      nameSpan.textContent = kand.subtitle ? `${kand.label} (${kand.subtitle})` : kand.label;
      btn.appendChild(nameSpan);

      if (typeof kand.confidence === 'number') {
        const pctSpan = document.createElement('span');
        pctSpan.className = 'tale-kandidat-pct';
        pctSpan.textContent = `${kand.confidence}%`;
        btn.appendChild(pctSpan);
      }

      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        skjulBoble();
        onVelg(kand);
      });
      listEl.appendChild(btn);
    }

    boble.appendChild(listEl);
    boble.hidden = false;
    plasserBoble();
    clearTimeout(boble._t);
    boble._t = setTimeout(() => { skjulBoble(); }, varighetMs);
  }

  function settTilstand(tilstandNavn) {
    for (const knapp of knapper) {
      const erAktiv = tilstandNavn !== 'klar' && knapp === aktivKnapp;
      const tilstand = erAktiv ? tilstandNavn : 'klar';
      knapp.dataset.tilstand = tilstand;
      if (tilstand !== 'opptak') {
        knapp.style.removeProperty('--tale-level');
      }
      const felt = knapp.dataset.taleFelt || 'art';
      const standardLabel = felt === 'lokasjon'
        ? t('tale.btn_location_aria')
        : t('tale.btn_species_aria');
      knapp.setAttribute('aria-label', tilstand === 'opptak' ? t('tale.btn_stop_aria') : standardLabel);
    }
    if (tilstandNavn !== 'opptak') {
      document.dispatchEvent(new CustomEvent('tale:level', {
        detail: { rms: 0, peak: 0, level: 0, pct: 0, deviceLabel: '' },
      }));
    }
    document.dispatchEvent(new CustomEvent('tale:tilstand', {
      detail: { tilstand: tilstandNavn, felt: aktivFelt },
    }));
  }

  function velgArtKandidat(item, label, opts = {}) {
    const { state, dom } = ctx || {};
    if (typeof ctx?.velgArt === 'function') {
      ctx.velgArt(item, opts);
      if (dom?.input && (!dom.input.value || opts.preserveResults)) {
        dom.input.value = label || speciesDisplayName(item) || '';
        dom.input.classList.add('species-selected');
      }
      document.dispatchEvent(new CustomEvent('tale:art-valgt', {
        detail: { item, label, pendingConfirm: Boolean(opts.pendingConfirm) },
      }));
      return;
    }
    if (state) {
      if (!opts.preserveResults) {
        state.currentResults = [item];
        state.activeIndex = 0;
      }
      state.selectedSpecies = item;
    }
    if (dom?.input) {
      dom.input.value = label || speciesDisplayName(item) || '';
      dom.input.classList.add('species-selected');
    }
    if (!opts.skipSync) {
      if (typeof ctx?.visResultater === 'function') ctx.visResultater();
      if (typeof ctx?.oppdaterSkjema === 'function') ctx.oppdaterSkjema();
    }
    document.dispatchEvent(new CustomEvent('tale:art-valgt', {
      detail: { item, label, pendingConfirm: Boolean(opts.pendingConfirm) },
    }));
  }

  function lagTaleResultatListeFraMatch(match, searchId = null) {
    const rawCands = Array.isArray(match?.candidates) && match.candidates.length > 0
      ? match.candidates
      : (match?.topMatch ? [match.topMatch] : []);
    const seen = new Set();
    const out = [];
    for (const cand of rawCands) {
      const item = cand?.item;
      if (!item) continue;
      const tid = item.taxonId ?? item.id;
      const key = tid != null
        ? `id:${tid}`
        : `name:${normaliserTekst(item.taxonName || item.norwegian || item.nameNob || '')}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const pct = Number.isFinite(cand.confidence)
        ? Math.round(cand.confidence)
        : Math.round((cand.score ?? 0) * 100);
      const entry = { ...item, _taleConfidence: pct };
      if (searchId != null) {
        Object.defineProperty(entry, '_taleSearchId', {
          value: searchId,
          enumerable: false,
          configurable: true,
        });
      }
      out.push(entry);
      if (out.length >= 12) break;
    }
    return out;
  }

  function visTaleArtTreff(match, extraDetail = {}) {
    const { state, dom } = ctx || {};
    const searchId = ++voiceSearchSeq;
    const candidateItems = lagTaleResultatListeFraMatch(match, searchId);
    if (!candidateItems.length) {
      clearVoiceLearningContext();
      return false;
    }

    const rawQuery = String(extraDetail?.rawSpeciesQuery || match?.transcript || '').trim();
    const group = normaliserArtsgruppeId(extraDetail?.speciesGroup || aktivArtsgruppe());
    lastVoiceSpeciesContext = rawQuery
      ? {
          searchId,
          rawSpeciesQuery: rawQuery,
          speciesGroup: group,
          model: extraDetail?.model || 'nb-whisper-base',
          timestamp: Date.now(),
        }
      : null;

    const topItem = match?.topMatch?.item || candidateItems[0];
    const topLabel = match?.topMatch?.label || speciesDisplayName(topItem) || '';

    if (state) {
      if (state.debounceTimer) {
        clearTimeout(state.debounceTimer);
        state.debounceTimer = null;
      }
      state.currentResults = candidateItems;
      state.activeIndex = 0;
      state.voiceConfirmPending = true;
    }
    if (dom?.input) {
      dom.input.dataset.pendingClear = 'false';
      dom.input.dataset.voiceConfirmPending = 'true';
    }
    if (dom?.resultsEl) {
      dom.resultsEl.style.display = '';
    }

    suppressNextLearning = true;
    try {
      velgArtKandidat(topItem, topLabel, {
        preserveResults: true,
        pendingConfirm: true,
        skipSync: true,
      });
    } finally {
      suppressNextLearning = false;
    }

    if (typeof ctx?.visResultater === 'function') {
      ctx.visResultater();
    }
    if (typeof ctx?.oppdaterSkjema === 'function') {
      ctx.oppdaterSkjema();
    }
    skjulBoble();
    document.dispatchEvent(new CustomEvent('tale:sokt', {
      detail: { ...match, pendingConfirm: true, ...extraDetail },
    }));
    return true;
  }

  function velgLokalitetKandidat(site) {
    const { dom } = ctx || {};
    if (typeof ctx?.velgLokalitet === 'function') {
      ctx.velgLokalitet(site);
      document.dispatchEvent(new CustomEvent('tale:lokalitet-valgt', { detail: site }));
      return;
    }
    if (dom?.placeInput && site?.name) {
      dom.placeInput.value = site.name;
      dom.placeInput.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }

  function hentAktuelleAktivitetValg() {
    const opts = ctx?.dom?.activitySelect?.options;
    if (!opts) return [];
    return Array.from(opts)
      .filter((o) => o && o.value)
      .map((o) => ({
        value: o.value,
        label: o.textContent?.trim() || o.value,
        canonical: o.dataset?.canonicalLabel || o.value,
      }));
  }

  function settSelectVerdi(selectEl, targetCanonical) {
    if (!selectEl || !targetCanonical) return false;
    const targetLower = String(targetCanonical).trim().toLowerCase();
    const matchOpt = Array.from(selectEl.options || []).find((opt) => {
      if (!opt) return false;
      const val = String(opt.value || '').trim().toLowerCase();
      const can = String(opt.dataset?.canonicalLabel || '').trim().toLowerCase();
      const txt = String(opt.textContent || '').trim().toLowerCase();
      return val === targetLower || can === targetLower || txt === targetLower;
    });
    if (!matchOpt) return false;
    selectEl.value = matchOpt.value;
    selectEl.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  function anvendKommandoFelter(cmd) {
    const { dom } = ctx || {};
    if (!dom || !cmd) return;

    // Antall settes FØR kjønn fordi syncPairGenderOption nullstiller «I par» hvis antall er oddetall/1
    if (cmd.unknownCount && dom.countUnknownCheckbox) {
      dom.countUnknownCheckbox.checked = true;
      dom.countUnknownCheckbox.dispatchEvent(new Event('change', { bubbles: true }));
    } else if (cmd.count != null && dom.countInput) {
      if (dom.countUnknownCheckbox?.checked) {
        dom.countUnknownCheckbox.checked = false;
        dom.countUnknownCheckbox.dispatchEvent(new Event('change', { bubbles: true }));
      }
      delete dom.countInput.dataset.isDefault;
      dom.countInput.value = String(cmd.count);
      dom.countInput.dispatchEvent(new Event('input', { bubbles: true }));
    }

    if (cmd.estimated && dom.countEstimatedCheckbox) {
      dom.countEstimatedCheckbox.checked = true;
      dom.countEstimatedCheckbox.dispatchEvent(new Event('change', { bubbles: true }));
    }

    if (cmd.age && dom.ageSelect) {
      settSelectVerdi(dom.ageSelect, cmd.age);
    }

    if (cmd.gender && dom.genderSelect) {
      settSelectVerdi(dom.genderSelect, cmd.gender);
    }

    if (cmd.activity && dom.activitySelect) {
      settSelectVerdi(dom.activitySelect, cmd.activity);
    }

    if (typeof ctx?.oppdaterSkjema === 'function') {
      ctx.oppdaterSkjema();
    }
  }

  function harAktivLokalitet() {
    const { state, dom } = ctx || {};
    return Boolean((dom?.placeInput?.value || state?.currentPlaceName || '').trim());
  }

  function harEstimertKommentar(comment) {
    return /\bestimert\s+antal/i.test(String(comment || ''));
  }

  function leggTilEstimertKommentar(comment) {
    const clean = String(comment || '').trim();
    if (harEstimertKommentar(clean)) return clean;
    return clean ? `${clean}. Estimert antal` : 'Estimert antal';
  }

  function aktivArtsgruppe() {
    if (typeof ctx?.getSpeciesGroup === 'function') {
      return normaliserArtsgruppeId(ctx.getSpeciesGroup());
    }
    return normaliserArtsgruppeId(ctx?.state?.selectedSpeciesGroup || ctx?.state?.speciesGroupId || '8');
  }

  function aktivArtsgrupper() {
    const current = aktivArtsgruppe();
    if (typeof ctx?.getSpeciesGroups === 'function') {
      const raw = ctx.getSpeciesGroups();
      if (Array.isArray(raw) && raw.length > 0) {
        return normaliserArtsgruppeListe(raw, current);
      }
    }
    const allGroups = ctx?.state?.enabledSpeciesGroups || getCachedSpeciesGroupsIndex()?.groups || null;
    return normaliserArtsgruppeListe(getActiveSearchGroupIds(current, allGroups), current);
  }

  function aktivArtsgruppeMeta() {
    if (typeof ctx?.speciesGroupMeta === 'function') {
      return ctx.speciesGroupMeta() || null;
    }
    return ctx?.state?.groupMeta || null;
  }

  function byggArtsgruppeMetaKart(groups) {
    const map = new Map();
    const fallbackMeta = aktivArtsgruppeMeta();
    for (const gid of groups) {
      const meta = finnArtsgruppeMetaFraKjelder(gid, {
        enabledSpeciesGroups: ctx?.state?.enabledSpeciesGroups,
        fallbackMeta,
      });
      if (meta) map.set(gid, meta);
    }
    return map;
  }

  function finnMatchendeObservasjoner(item, cmd = {}) {
    const { state, dom } = ctx || {};
    const list = Array.isArray(state?.observations) ? state.observations : [];
    const targetGroup = normaliserArtsgruppeId(item?.speciesGroupId || aktivArtsgruppe());
    const targetId = item?.taxonId ?? item?.id ?? null;
    const targetLatin = String(item?.scientificName || item?.latin || '').trim().toLowerCase();
    const targetNames = new Set(
      [item?.taxonName, item?.nameNob, item?.nynorsk, item?.nameNno]
        .filter(Boolean)
        .map((s) => String(s).trim().toLowerCase())
    );

    const sameSpecies = (obs) => {
      if (!obs || obs.sentTs || !obs.species) return false;
      const obsGroup = normaliserArtsgruppeId(obs.speciesGroupId ?? obs.species?.speciesGroupId ?? '8');
      if (obsGroup !== targetGroup) return false;
      const sp = obs.species;
      const spId = sp.taxonId ?? sp.id ?? null;
      if (targetId != null && spId != null && String(targetId) === String(spId) && /^\d+$/.test(String(targetId))) {
        return true;
      }
      const spLatin = String(sp.scientificName || sp.latin || '').trim().toLowerCase();
      if (targetLatin && spLatin && targetLatin === spLatin) return true;
      const obsNames = [sp.taxonName, sp.nameNob, sp.nynorsk, sp.nameNno]
        .filter(Boolean)
        .map((s) => String(s).trim().toLowerCase());
      return obsNames.some((n) => targetNames.has(n));
    };

    let candidates = list.filter(sameSpecies);
    if (!candidates.length) return [];

    // Foretrekk rader på valgt lokalitet hvis brukeren har valgt plass
    const activePlaceName = (dom?.placeInput?.value || state?.currentPlaceName || '').trim().toLowerCase();
    const activePlaceId = state?.currentPlaceId != null && state.currentPlaceId !== '' ? String(state.currentPlaceId) : null;
    if (activePlaceName || activePlaceId) {
      const atActivePlace = candidates.filter((obs) => {
        if (activePlaceId && obs.placeId != null && String(obs.placeId) === activePlaceId) return true;
        return activePlaceName && String(obs.placeName || '').trim().toLowerCase() === activePlaceName;
      });
      if (atActivePlace.length > 0) {
        candidates = atActivePlace;
      }
    }

    if (cmd.activity) {
      const targetAct = activityBokmalName(cmd.activity).toLowerCase();
      const byAct = candidates.filter((obs) => activityBokmalName(obs.activity || '').toLowerCase() === targetAct);
      if (byAct.length > 0) candidates = byAct;
    }
    if (cmd.age) {
      const targetAge = String(cmd.age).trim().toLowerCase();
      const byAge = candidates.filter((obs) => String(obs.age || '').trim().toLowerCase() === targetAge);
      if (byAge.length > 0) candidates = byAge;
    }
    if (cmd.gender) {
      const targetGender = genderBokmalName(cmd.gender).toLowerCase();
      const byGender = candidates.filter((obs) => genderBokmalName(obs.gender || '').toLowerCase() === targetGender);
      if (byGender.length > 0) candidates = byGender;
    }

    return candidates;
  }

  function radEtikett(obs) {
    const spName = obs?.species ? speciesDisplayName(obs.species) : '';
    const countPart = obs?.count == null ? 'ukjend' : String(obs.count);
    const parts = [spName, countPart];
    if (obs?.age) parts.push(obs.age);
    if (obs?.gender) parts.push(obs.gender);
    if (obs?.activity) parts.push(obs.activity);
    return parts.filter(Boolean).join(' · ');
  }

  function formaterSkjemaOppsummering(artLabel, cmd) {
    const parts = [artLabel];
    if (cmd.unknownCount) parts.push('?');
    else if (cmd.count != null) parts.push(cmd.estimated ? `~${cmd.count}` : String(cmd.count));
    else if (cmd.estimated) parts.push('~');
    if (cmd.age) parts.push(cmd.age);
    if (cmd.gender) parts.push(cmd.gender);
    if (cmd.activity) parts.push(cmd.activity);
    return `✓ ${parts.join(' · ')}`;
  }

  function utforTaleKommando(cmd, artItem, artLabel, runnerUps = [], allowAutoSelect = false) {
    const { state } = ctx || {};
    const existingRows = finnMatchendeObservasjoner(artItem, cmd);

    // Spesialtilfelle: «pilfink estimert» når det allerede finnes rad i lista -> oppdater eksisterende rad
    const treatAsSetEstimated = cmd.action === 'set_estimated' || (
      cmd.action === 'register' &&
      cmd.estimated &&
      cmd.count == null &&
      !cmd.unknownCount &&
      !cmd.age &&
      !cmd.gender &&
      !cmd.activity &&
      existingRows.length > 0
    );

    if (treatAsSetEstimated) {
      const settEstimertPaRad = (obs) => {
        const prevComment = obs.comment;
        const prevTil = obs.tilKlokkeslett;
        obs.comment = leggTilEstimertKommentar(obs.comment);
        obs.tilKlokkeslett = toLocalISOString(new Date());
        ctx?.lagreListe?.();
        ctx?.visListe?.();
        visBoble(`✓ ${artLabel} · ~`);
        ctx?.varsle?.(t('tale.cmd_estimated_set', { art: artLabel }), {
          raw: true,
          duration: 5000,
          onUndo: () => {
            if (prevComment === undefined) delete obs.comment;
            else obs.comment = prevComment;
            if (prevTil === undefined) delete obs.tilKlokkeslett;
            else obs.tilKlokkeslett = prevTil;
            ctx?.lagreListe?.();
            ctx?.visListe?.();
            ctx?.varsle?.(t('tale.cmd_estimated_undone', { art: artLabel }), { raw: true, duration: 2500 });
          },
        });
      };

      if (existingRows.length === 0) {
        velgArtKandidat(artItem, artLabel);
        anvendKommandoFelter({ ...cmd, estimated: true });
        visBoble(`✓ ${artLabel} · ~`);
        return;
      }
      if (existingRows.length === 1) {
        settEstimertPaRad(existingRows[0]);
        return;
      }
      visKandidatBoble(
        t('tale.cmd_choose_row_estimated', { art: artLabel }),
        existingRows.map((obs) => ({ label: radEtikett(obs), obs })),
        (kand) => settEstimertPaRad(kand.obs),
        12000
      );
      return;
    }

    if (cmd.action === 'add') {
      const delta = cmd.count != null ? cmd.count : 1;
      const okRad = (obs) => {
        const prevCount = obs.count;
        const nextCount = (prevCount == null ? 0 : Number(prevCount)) + delta;
        if (genderBokmalName(obs.gender || '') === 'I par' && !isValidPairCount(nextCount)) {
          visBoble(t('obs.pair_even_count_required'), true);
          return;
        }
        const prevComment = obs.comment;
        const prevTil = obs.tilKlokkeslett;
        obs.count = nextCount;
        if (cmd.estimated) {
          obs.comment = leggTilEstimertKommentar(obs.comment);
        }
        obs.tilKlokkeslett = toLocalISOString(new Date());
        ctx?.lagreListe?.();
        ctx?.visListe?.();
        visBoble(`✓ +${delta} ${artLabel} (${nextCount})`);
        ctx?.varsle?.(t('tale.cmd_added_count', { delta, art: artLabel, total: nextCount }), {
          raw: true,
          duration: 5000,
          onUndo: () => {
            obs.count = prevCount;
            if (prevComment === undefined) delete obs.comment;
            else obs.comment = prevComment;
            if (prevTil === undefined) delete obs.tilKlokkeslett;
            else obs.tilKlokkeslett = prevTil;
            ctx?.lagreListe?.();
            ctx?.visListe?.();
            ctx?.varsle?.(t('tale.cmd_added_undone', { delta, art: artLabel }), { raw: true, duration: 2500 });
          },
        });
      };

      if (existingRows.length === 0) {
        velgArtKandidat(artItem, artLabel);
        const defaultActivity = cmd.activity || 'Stasjonær';
        anvendKommandoFelter({ ...cmd, count: delta, activity: defaultActivity });
        if (harAktivLokalitet() && typeof ctx?.registrerObservasjon === 'function') {
          if (cmd.gender && genderBokmalName(cmd.gender) === 'I par' && !isValidPairCount(delta)) {
            visBoble(t('obs.pair_even_count_required'), true);
            return;
          }
          ctx.registrerObservasjon();
          visBoble(`✓ +${delta} ${artLabel}`);
        } else {
          visBoble(
            harAktivLokalitet() ? formaterSkjemaOppsummering(artLabel, { ...cmd, count: delta }) : t('tale.no_location_selected'),
            !harAktivLokalitet()
          );
        }
        return;
      }

      if (existingRows.length === 1) {
        okRad(existingRows[0]);
        return;
      }

      visKandidatBoble(
        t('tale.cmd_choose_row_add', { art: artLabel }),
        existingRows.map((obs) => ({ label: radEtikett(obs), obs })),
        (kand) => okRad(kand.obs),
        12000
      );
      return;
    }

    if (cmd.action === 'remove') {
      if (existingRows.length === 0) {
        visBoble(t('tale.cmd_row_not_found', { art: artLabel }), true);
        return;
      }

      const fjernFraRad = (obs) => {
        const list = Array.isArray(state?.observations) ? state.observations : [];
        const idx = list.indexOf(obs);
        if (idx === -1) return;

        const prevCount = obs.count == null ? null : Number(obs.count);
        const delta = cmd.count != null ? cmd.count : 1;
        const skalSlettes = (cmd.isDeleteVerb && cmd.count == null) ||
          prevCount == null ||
          prevCount <= delta;

        if (skalSlettes) {
          const snapshot = { ...obs };
          list.splice(idx, 1);
          ctx?.lagreListe?.();
          ctx?.visListe?.();
          const msg = t('tale.cmd_deleted_row', { art: artLabel });
          visBoble(`✓ ${msg}`);
          ctx?.varsle?.(msg, {
            raw: true,
            duration: 5000,
            onUndo: () => {
              list.splice(Math.min(idx, list.length), 0, snapshot);
              ctx?.lagreListe?.();
              ctx?.visListe?.();
            },
          });
          return;
        }

        const nextCount = prevCount - delta;
        if (genderBokmalName(obs.gender || '') === 'I par' && !isValidPairCount(nextCount)) {
          visBoble(t('obs.pair_even_count_required'), true);
          return;
        }
        const prevTil = obs.tilKlokkeslett;
        obs.count = nextCount;
        obs.tilKlokkeslett = toLocalISOString(new Date());
        ctx?.lagreListe?.();
        ctx?.visListe?.();
        visBoble(`✓ -${delta} ${artLabel} (${nextCount})`);
        ctx?.varsle?.(t('tale.cmd_removed_count', { delta, art: artLabel, rest: nextCount }), {
          raw: true,
          duration: 5000,
          onUndo: () => {
            obs.count = prevCount;
            if (prevTil === undefined) delete obs.tilKlokkeslett;
            else obs.tilKlokkeslett = prevTil;
            ctx?.lagreListe?.();
            ctx?.visListe?.();
            ctx?.varsle?.(t('tale.cmd_removed_undone', { delta, art: artLabel }), { raw: true, duration: 2500 });
          },
        });
      };

      if (existingRows.length === 1) {
        fjernFraRad(existingRows[0]);
        return;
      }

      const headerKey = (cmd.isDeleteVerb && cmd.count == null)
        ? 'tale.cmd_choose_row_delete'
        : 'tale.cmd_choose_row_remove';
      visKandidatBoble(
        t(headerKey, { art: artLabel }),
        existingRows.map((obs) => ({ label: radEtikett(obs), obs })),
        (kand) => fjernFraRad(kand.obs),
        12000
      );
      return;
    }

    // Standard registrering (evt. med antall, alder, kjønn, estimert og/eller aktivitet)
    velgArtKandidat(artItem, artLabel);
    anvendKommandoFelter(cmd);

    if (cmd.activity && harAktivLokalitet() && typeof ctx?.registrerObservasjon === 'function') {
      const cnt = cmd.count != null ? cmd.count : 1;
      if (cmd.gender && genderBokmalName(cmd.gender) === 'I par' && !isValidPairCount(cnt, { unknownCount: cmd.unknownCount })) {
        visBoble(t('obs.pair_even_count_required'), true);
        return;
      }
      ctx.registrerObservasjon();
      visBoble(formaterSkjemaOppsummering(artLabel, cmd));
      return;
    }

    if (!cmd.hasCommandModifiers && runnerUps.length > 0) {
      visKandidatBoble(
        t('tale.selected_with_alts', {
          valgt: artLabel,
          pct: Math.round((artItem.confidence ?? 0)) || '',
        }).replace(/\(\s*%\)/, '').trim(),
        runnerUps,
        (kand) => {
          velgArtKandidat(kand.item, kand.label);
          visBoble(`✓ ${kand.label}`, false, 2400);
        },
        allowAutoSelect ? 7000 : 12000
      );
      return;
    }

    visBoble(formaterSkjemaOppsummering(artLabel, cmd));
  }

  /**
   * Behandler transkribert artsresultat (Modus A): tolker eventuelle talekommandoer
   * (antall, alder, kjønn, aktivitet, legg til, fjern, estimert) og finner arten
   * i lokal artsbase, med ett-trykks bekreftelse ved uvanlige funn.
   */
  async function anvendWhisperArtResultat(transcript, meta = {}) {
    clearVoiceLearningContext();
    const lang = hentBrukerSprak();
    const { state, dom } = ctx || {};
    const cmd = parseVoiceCommand(transcript, { activities: hentAktuelleAktivitetValg() });
    const speciesQuery = cmd.speciesQuery || transcript;
    const activeGroup = aktivArtsgruppe();
    const speciesGroups = aktivArtsgrupper();
    const erFlergruppe = speciesGroups.length > 1;
    const primaryGroup = speciesGroups[0] || activeGroup;
    const erFugl = !erFlergruppe && primaryGroup === '8';

    let match;
    if (erFlergruppe) {
      const inkludererFugl = speciesGroups.includes('8');
      const month = inkludererFugl ? hentObservasjonsMaaned() : false;
      const seasonalContext = inkludererFugl
        ? readLocalSeasonalContext({
            month,
            siteId: state?.currentPlaceId,
            placeName: dom?.placeInput?.value?.trim() || state?.currentPlaceName || '',
            areas: state?.currentPlaceAreas,
            observations: state?.observations,
          })
        : {};
      const res = await sokArterForGrupper([speciesQuery], speciesGroups, lang, {
        includeSubtaxa: erUnderartAktivert(),
        searchFn: ctx?.sokGruppeArter,
        preferredGroup: activeGroup,
        month,
        seasonalContext,
        groupMetaMap: byggArtsgruppeMetaKart(speciesGroups),
        enabledSpeciesGroups: state?.enabledSpeciesGroups,
        fallbackMeta: aktivArtsgruppeMeta(),
      });
      match = res.match;
      if (!match?.topMatch && (res.source === 'offline_empty' || res.source === 'non_bird_error')) {
        if (res.source === 'offline_empty' && res.hasOfflineList && match?.transcript) {
          visBoble(t('tale.species_not_found', { art: match.transcript }), true);
          return;
        }
        const offlineKey = res.hasOfflineList ? 'species.no_offline_hits' : 'species.offline_birds_only';
        visBoble(
          t(res.source === 'offline_empty' ? offlineKey : 'species.non_bird_offline_err'),
          true
        );
        return;
      }
    } else if (erFugl) {
      const month = hentObservasjonsMaaned();
      const seasonalContext = readLocalSeasonalContext({
        month,
        siteId: state?.currentPlaceId,
        placeName: dom?.placeInput?.value?.trim() || state?.currentPlaceName || '',
        areas: state?.currentPlaceAreas,
        observations: state?.observations,
      });
      match = await finnBesteArtMedFuzzy(speciesQuery, lang, { month, seasonalContext, speciesGroup: '8' });
    } else {
      const groupMeta = primaryGroup === activeGroup
        ? aktivArtsgruppeMeta()
        : finnArtsgruppeMetaFraKjelder(primaryGroup, { enabledSpeciesGroups: state?.enabledSpeciesGroups });
      const res = await sokArtForGruppe([speciesQuery], primaryGroup, lang, {
        includeSubtaxa: erUnderartAktivert(),
        searchFn: ctx?.sokGruppeArter,
        speciesFile: groupMeta?.speciesFile,
      });
      match = res.match;
      if (!match?.topMatch && (res.source === 'offline_empty' || res.source === 'non_bird_error')) {
        if (res.source === 'offline_empty' && res.hasOfflineList && match?.transcript) {
          visBoble(t('tale.species_not_found', { art: match.transcript }), true);
          return;
        }
        const offlineKey = res.hasOfflineList ? 'species.no_offline_hits' : 'species.offline_birds_only';
        visBoble(
          t(res.source === 'offline_empty' ? offlineKey : 'species.non_bird_offline_err'),
          true
        );
        return;
      }
    }

    if (!match || !match.transcript) {
      visBoble(t('tale.heard_nothing'), true);
      return;
    }

    if (match.topMatch) {
      if (cmd.hasCommandModifiers) {
        if (match.requiresConfirmation && match.candidates.length > 0) {
          visKandidatBoble(
            t('tale.did_you_mean', { tekst: match.topMatch.label }),
            match.candidates,
            (kand) => {
              utforTaleKommando(cmd, kand.item, kand.label, [], true);
            },
            12000
          );
          document.dispatchEvent(new CustomEvent('tale:sokt', { detail: { ...match, command: cmd } }));
          return;
        }
        utforTaleKommando(cmd, match.topMatch.item, match.topMatch.label, [], match.autoSelect);
        document.dispatchEvent(new CustomEvent('tale:sokt', { detail: { ...match, command: cmd } }));
        return;
      }

      visTaleArtTreff(match, {
        command: cmd,
        rawSpeciesQuery: speciesQuery,
        speciesGroup: normaliserArtsgruppeId(match.topMatch?.item?.speciesGroupId || primaryGroup),
        model: meta.model || 'nb-whisper-base',
      });
      return;
    }

    visBoble(t('tale.species_not_found', { art: match.transcript }), true);
  }

  /**
   * Behandler transkribert lokalitetsresultat (Modus B) med auto-valg (>80 %) eller hurtigknapper.
   */
  async function anvendLokalitetResultat(transcript, localities) {
    clearVoiceLearningContext();
    const { dom } = ctx || {};
    const match = matchLocalityTranscript(transcript, localities);

    if (!match.transcript) {
      visBoble(t('tale.heard_nothing'), true);
      return;
    }

    if (match.autoSelect && match.topMatch) {
      velgLokalitetKandidat(match.topMatch.item);
      const runnerUps = match.candidates.slice(1).filter((c) => c.score >= 0.58);
      if (runnerUps.length > 0) {
        visKandidatBoble(
          t('tale.selected_with_alts', {
            valgt: match.topMatch.label,
            pct: match.topMatch.confidence,
          }),
          runnerUps,
          (kand) => {
            velgLokalitetKandidat(kand.item);
            visBoble(`✓ ${kand.label}`, false, 2400);
          },
          7000
        );
      } else {
        visBoble(`✓ ${match.topMatch.label} (${match.topMatch.confidence} %)`);
      }
      document.dispatchEvent(new CustomEvent('tale:lokalitet-sokt', { detail: match }));
      return;
    }

    if (match.candidates.length > 0) {
      if (dom?.placeInput) {
        dom.placeInput.value = match.transcript;
        dom.placeInput.dispatchEvent(new Event('input', { bubbles: true }));
      }
      visKandidatBoble(
        t('tale.did_you_mean', { tekst: match.transcript }),
        match.candidates,
        (kand) => {
          velgLokalitetKandidat(kand.item);
          visBoble(`✓ ${kand.label}`, false, 2400);
        }
      );
      document.dispatchEvent(new CustomEvent('tale:lokalitet-sokt', { detail: match }));
      return;
    }

    if (dom?.placeInput) {
      dom.placeInput.value = match.transcript;
      dom.placeInput.dispatchEvent(new Event('input', { bubbles: true }));
    }
    visBoble(t('tale.location_not_found', { navn: match.transcript }), true);
  }

  /**
   * Henter aktiv lokalitetsliste fra kontekst (for Modus B prompt og matching).
   */
  async function hentLokalitetListe() {
    if (typeof ctx?.hentLokaliteter === 'function') {
      try {
        const list = await ctx.hentLokaliteter();
        if (Array.isArray(list)) return list;
      } catch {
        // Fall tilbake til appState under
      }
    }
    const { state } = ctx || {};
    return [
      ...(state?.currentAoSites || []),
      ...(state?.unfilteredAoSites || []),
      ...(state?.lastBboxSites || []),
    ];
  }

  function clearPostRollTimer() {
    if (postRollTimer !== null) {
      clearTimeout(postRollTimer);
      postRollTimer = null;
    }
  }

  function avbrytPostRoll({ cancelRecorder = true, resetUi = true } = {}) {
    clearPostRollTimer();
    const wasPending = whisperPostRollPending;
    whisperPostRollPending = false;
    if (wasPending) {
      whisperTenker = false;
      if (cancelRecorder && recorder.isRecording()) {
        recorder.cancel();
      }
      if (resetUi) {
        settTilstand('klar');
        skjulBoble();
      }
    }
    return wasPending;
  }

  /**
   * Kjører NB-Whisper på ferdig 16 kHz mono lydopptak i Web Worker.
   */
  async function behandleWhisperResultat(resultPromise, felt) {
    clearPostRollTimer();
    whisperPostRollPending = false;
    whisperOpptakPaagaar = false;
    whisperStartPending = false;
    pendingReleaseAction = null;
    whisperTenker = true;
    settTilstand('tenker');
    visBoble(t('tale.transcribing'), false, 0);

    try {
      const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
      let recResult = await resultPromise;
      let audio = recResult.audio;
      const { diag: recDiag } = recResult;
      if (recDiag) {
        writeLastRecordingDiagnostics({ ...recDiag, error: '' });
      }
      const tResampleEnd = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const resampleMs = Math.max(0, Math.round(tResampleEnd - t0));

      const mode = felt === 'lokasjon' ? 'locality' : 'species';
      const localities = mode === 'locality' ? await hentLokalitetListe() : [];
      const { state, dom } = ctx || {};
      const activeGroup = aktivArtsgruppe();
      const speciesGroups = aktivArtsgrupper();
      const erFlergruppe = speciesGroups.length > 1;
      const speciesGroup = speciesGroups[0] || activeGroup;
      const inkludererFugl = speciesGroups.includes('8');
      const erFugl = !erFlergruppe && speciesGroup === '8';
      const month = hentObservasjonsMaaned();
      const seasonalCtx = mode === 'species' && inkludererFugl
        ? readLocalSeasonalContext({
            month,
            siteId: state?.currentPlaceId,
            placeName: dom?.placeInput?.value?.trim() || state?.currentPlaceName || '',
            areas: state?.currentPlaceAreas,
            observations: state?.observations,
          })
        : null;

      let groupName = '';
      let groupNames = [];
      let speciesSeedNames = [];
      let localSpeciesNames = seasonalCtx?.localPromptNames || [];
      if (mode === 'species' && erFlergruppe) {
        const lang = hentBrukerSprak();
        const groupMetaMap = byggArtsgruppeMetaKart(speciesGroups);
        groupNames = speciesGroups
          .map((gid) => {
            const m = groupMetaMap.get(gid);
            return String((lang === 'nn' ? (m?.nameNn || m?.nameNb) : (m?.nameNb || m?.nameNn)) || '').trim();
          })
          .filter(Boolean);

        // Hent frønamn per avhuka artsgruppe og flett dei jamt (round-robin) opp til 50 namn
        const pools = await Promise.all(speciesGroups.map(async (gid) => {
          if (gid === '8') {
            const seasonalBirds = buildSeasonalSpeciesSeedNames({
              month,
              extraNames: [],
              localSpeciesNames: [],
              maxNames: 50,
            });
            return seasonalBirds.length > 0 ? seasonalBirds : CURATED_BIRD_SEED_NAMES;
          }
          const m = groupMetaMap.get(gid);
          const metaSeeds = Array.isArray(m?.voiceSeedNames) ? m.voiceSeedNames : [];
          const offlineSeeds = await hentOfflineGruppeSeedNavn(gid, lang, m?.speciesFile, 50);
          return [...metaSeeds, ...offlineSeeds];
        }));

        const settSeed = new Set();
        speciesSeedNames = [];
        const maxPoolLen = Math.max(0, ...pools.map((p) => p.length));
        for (let idx = 0; idx < maxPoolLen && speciesSeedNames.length < 50; idx += 1) {
          for (const pool of pools) {
            if (idx >= pool.length) continue;
            const ren = String(pool[idx] || '').trim();
            if (!ren) continue;
            const key = ren.toLowerCase();
            if (settSeed.has(key)) continue;
            settSeed.add(key);
            speciesSeedNames.push(ren);
            if (speciesSeedNames.length >= 50) break;
          }
        }

        const activeGroupSet = new Set(speciesGroups);
        const settObs = new Set();
        const fraObs = [];
        for (const n of Array.isArray(seasonalCtx?.localPromptNames) ? seasonalCtx.localPromptNames : []) {
          const ren = String(n || '').trim();
          if (!ren || settObs.has(ren.toLowerCase())) continue;
          settObs.add(ren.toLowerCase());
          fraObs.push(ren);
          if (fraObs.length >= 15) break;
        }
        for (const obs of Array.isArray(state?.observations) ? state.observations : []) {
          if (!obs || !obs.species) continue;
          const obsGroup = normaliserArtsgruppeId(obs.speciesGroupId ?? obs.species?.speciesGroupId ?? '8');
          if (!activeGroupSet.has(obsGroup)) continue;
          const n = String(speciesDisplayName(obs.species) || obs.species.taxonName || '').trim();
          if (!n || settObs.has(n.toLowerCase())) continue;
          settObs.add(n.toLowerCase());
          fraObs.push(n);
          if (fraObs.length >= 15) break;
        }
        localSpeciesNames = fraObs;
      } else if (mode === 'species' && !erFugl) {
        const meta = speciesGroup === activeGroup
          ? aktivArtsgruppeMeta()
          : finnArtsgruppeMetaFraKjelder(speciesGroup, { enabledSpeciesGroups: state?.enabledSpeciesGroups });
        const lang = hentBrukerSprak();
        groupName = (lang === 'nn' ? meta?.nameNn : meta?.nameNb) || meta?.nameNb || '';
        const metaSeeds = Array.isArray(meta?.voiceSeedNames) ? meta.voiceSeedNames : [];
        const offlineSeeds = await hentOfflineGruppeSeedNavn(speciesGroup, lang, meta?.speciesFile, 50);
        const settSeed = new Set();
        speciesSeedNames = [];
        for (const rawName of [...metaSeeds, ...offlineSeeds]) {
          const ren = String(rawName || '').trim();
          if (!ren) continue;
          const key = ren.toLowerCase();
          if (settSeed.has(key)) continue;
          settSeed.add(key);
          speciesSeedNames.push(ren);
          if (speciesSeedNames.length >= 50) break;
        }
        const settObs = new Set();
        const fraObs = [];
        for (const obs of Array.isArray(state?.observations) ? state.observations : []) {
          if (!obs || !obs.species) continue;
          const obsGroup = normaliserArtsgruppeId(obs.speciesGroupId ?? obs.species?.speciesGroupId ?? '8');
          if (obsGroup !== speciesGroup) continue;
          const n = String(speciesDisplayName(obs.species) || obs.species.taxonName || '').trim();
          if (!n || settObs.has(n.toLowerCase())) continue;
          settObs.add(n.toLowerCase());
          fraObs.push(n);
          if (fraObs.length >= 15) break;
        }
        localSpeciesNames = fraObs;
      }

      let transcription;
      try {
        transcription = await transcribeAudioWithWhisper(audio, {
          mode,
          localities,
          month,
          speciesGroup,
          speciesGroups: erFlergruppe ? speciesGroups : undefined,
          groupName,
          groupNames: erFlergruppe ? groupNames : undefined,
          speciesSeedNames,
          localSpeciesNames,
        });
      } finally {
        audio = null;
        if (recResult && typeof recResult === 'object') {
          recResult.audio = null;
        }
        recResult = null;
      }

      const { text, device, dtype, numThreads, durationMs } = transcription;

      whisperTenker = false;
      settTilstand('klar');

      const trimmed = String(text || '').trim();
      if (!trimmed) {
        writeLastRecordingDiagnostics({
          ...(recDiag && typeof recDiag === 'object' ? recDiag : {}),
          error: 'whisper_empty',
        });
        console.info(
          `[Kryss Tale] ${device} (${dtype}, ${numThreads} tråd(ar)) | opptak/resampling: ${resampleMs} ms | inferens: ${durationMs} ms | resultat: tomt`
        );
        visBoble(t('tale.heard_nothing'), true);
        return;
      }

      const tMatchStart = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (mode === 'locality') {
        await anvendLokalitetResultat(trimmed, localities);
      } else {
        const modelTag = dtype ? `nb-whisper-base-${dtype}` : 'nb-whisper-base';
        await anvendWhisperArtResultat(trimmed, { model: modelTag });
      }
      const tMatchEnd = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const matchMs = Math.max(0, Math.round(tMatchEnd - tMatchStart));
      console.info(
        `[Kryss Tale] ${device} (${dtype}, ${numThreads} tråd(ar)) | opptak/resampling: ${resampleMs} ms | inferens: ${durationMs} ms | matching: ${matchMs} ms | «${trimmed}»`
      );
    } catch (err) {
      whisperTenker = false;
      settTilstand('klar');
      const errMsg = err?.code ? `${err.code}: ${err.message || ''}` : (err?.message || String(err || 'ukjend feil'));
      writeLastRecordingDiagnostics({
        ...(err?.diag && typeof err.diag === 'object' ? err.diag : {}),
        error: errMsg,
      });
      console.warn('[Kryss Tale] Opptak/transkripsjon feila:', errMsg, err?.diag || '');
      visBoble(feilmeldingForOpptak(err), true);
    }
  }

  async function startWhisperOpptak() {
    if (taleCleanedUp || whisperStartPending || whisperOpptakPaagaar || whisperPostRollPending || whisperTenker) return;
    lastVoiceSpeciesContext = null;
    whisperStartPending = true;
    // Start lasting av WASM-modellen fra Cache Storage parallelt med opptaket
    void warmUpWhisperWorker();
    try {
      await recorder.start();
      whisperStartPending = false;
      const releaseAction = pendingReleaseAction;
      pendingReleaseAction = null;

      if (taleCleanedUp || releaseAction === 'cancel') {
        recorder.cancel();
        whisperOpptakPaagaar = false;
        settTilstand('klar');
        return;
      }

      whisperOpptakPaagaar = true;
      settTilstand('opptak');
      visOpptakBoble(t('tale.listening_whisper'));

      if (releaseAction === 'stop') {
        stoppWhisperOpptak();
      }
    } catch (err) {
      whisperStartPending = false;
      pendingReleaseAction = null;
      whisperOpptakPaagaar = false;
      settTilstand('klar');
      if (err?.code === 'cancelled') {
        return;
      }
      const errMsg = err?.code ? `${err.code}: ${err.message || ''}` : (err?.message || String(err || 'ukjend feil'));
      writeLastRecordingDiagnostics({ error: `start(${errMsg})` });
      visBoble(feilmeldingForOpptak(err), true);
    }
  }

  function stoppWhisperOpptak() {
    if (!whisperOpptakPaagaar || whisperPostRollPending) return;
    const feltSnapshot = aktivFelt;
    whisperOpptakPaagaar = false;
    whisperPostRollPending = true;
    whisperTenker = true;
    // Oppdater UI umiddelbart så brukaren ser at opptaket blir tolka medan post-roll fangar slutten av ordet
    settTilstand('tenker');
    visBoble(t('tale.transcribing'), false, 0);

    const finalizeStop = () => {
      postRollTimer = null;
      whisperPostRollPending = false;
      if (taleCleanedUp || !recorder.isRecording()) {
        whisperTenker = false;
        settTilstand('klar');
        skjulBoble();
        return;
      }
      const resultPromise = recorder.stop();
      void behandleWhisperResultat(resultPromise, feltSnapshot);
    };

    if (POST_ROLL_MS <= 0) {
      finalizeStop();
      return;
    }
    clearPostRollTimer();
    postRollTimer = setTimeout(finalizeStop, POST_ROLL_MS);
  }

  /**
   * Fallback: eksisterende lokal Web Speech API-søk når NB-Whisper-modellen ikke er lastet ned.
   */
  async function anvendWebSpeechSok(alternativer, felt) {
    clearVoiceLearningContext();
    if (felt === 'lokasjon') {
      const localities = await hentLokalitetListe();
      await anvendLokalitetResultat(alternativer[0] || '', localities);
      return;
    }

    const firstRaw = String(alternativer?.[0] || '').trim();
    if (firstRaw) {
      const cmd = parseVoiceCommand(firstRaw, { activities: hentAktuelleAktivitetValg() });
      if (cmd.hasCommandModifiers) {
        await anvendWhisperArtResultat(firstRaw, { model: 'web-speech' });
        return;
      }
    }

    const { state, dom } = ctx || {};
    const activeGroup = aktivArtsgruppe();
    const speciesGroups = aktivArtsgrupper();
    const erFlergruppe = speciesGroups.length > 1;
    const speciesGroup = speciesGroups[0] || activeGroup;
    const erFugl = !erFlergruppe && speciesGroup === '8';

    let res;
    if (erFlergruppe) {
      const lang = hentBrukerSprak();
      const inkludererFugl = speciesGroups.includes('8');
      const month = inkludererFugl ? hentObservasjonsMaaned() : false;
      const seasonalContext = inkludererFugl
        ? readLocalSeasonalContext({
            month,
            siteId: state?.currentPlaceId,
            placeName: dom?.placeInput?.value?.trim() || state?.currentPlaceName || '',
            areas: state?.currentPlaceAreas,
            observations: state?.observations,
          })
        : {};
      res = await sokArterForGrupper(alternativer, speciesGroups, lang, {
        includeSubtaxa: erUnderartAktivert(),
        searchFn: ctx?.sokGruppeArter,
        preferredGroup: activeGroup,
        month,
        seasonalContext,
        groupMetaMap: byggArtsgruppeMetaKart(speciesGroups),
        enabledSpeciesGroups: state?.enabledSpeciesGroups,
        fallbackMeta: aktivArtsgruppeMeta(),
      });
      if (!res.vistTekst) {
        visBoble(t('tale.heard_nothing'), true);
        return;
      }
      if (res.treff.length === 0 && !res.hasOfflineList && (res.source === 'offline_empty' || res.source === 'non_bird_error')) {
        if (state) {
          state.selectedSpecies = null;
          state.currentResults = [];
          state.activeIndex = -1;
        }
        if (dom?.input) {
          dom.input.value = res.vistTekst;
          dom.input.dataset.pendingClear = 'false';
          dom.input.classList.remove('species-selected', 'is-marked', 'field-highlight');
        }
        if (typeof ctx?.visResultater === 'function') ctx.visResultater();
        if (typeof ctx?.oppdaterSkjema === 'function') ctx.oppdaterSkjema();
        visBoble(
          t(res.source === 'offline_empty' ? 'species.offline_birds_only' : 'species.non_bird_offline_err'),
          true
        );
        return;
      }
    } else if (erFugl) {
      res = await sokArtOgUnderartLokalt(alternativer, undefined, { speciesGroup: '8' });
      if (!res.vistTekst) {
        visBoble(t('tale.heard_nothing'), true);
        return;
      }

      // Hvis eksakt/delstreng-søk ikke fant treff, prøv norsk dialekt-fuzzy-matching (kun fugl)
      if (res.treff.length === 0) {
        const fuzzy = await finnBesteArtMedFuzzy(res.vistTekst, undefined, { speciesGroup: '8' });
        if (fuzzy.candidates.length > 0) {
          await anvendWhisperArtResultat(res.vistTekst);
          return;
        }
      }
    } else {
      const meta = speciesGroup === activeGroup
        ? aktivArtsgruppeMeta()
        : finnArtsgruppeMetaFraKjelder(speciesGroup, { enabledSpeciesGroups: state?.enabledSpeciesGroups });
      res = await sokArtForGruppe(alternativer, speciesGroup, hentBrukerSprak(), {
        includeSubtaxa: erUnderartAktivert(),
        searchFn: ctx?.sokGruppeArter,
        speciesFile: meta?.speciesFile,
      });
      if (!res.vistTekst) {
        visBoble(t('tale.heard_nothing'), true);
        return;
      }
      if (res.treff.length === 0 && (res.source === 'offline_empty' || res.source === 'non_bird_error')) {
        if (state) {
          state.selectedSpecies = null;
          state.currentResults = [];
          state.activeIndex = -1;
        }
        if (dom?.input) {
          dom.input.value = res.vistTekst;
          dom.input.dataset.pendingClear = 'false';
          dom.input.classList.remove('species-selected', 'is-marked', 'field-highlight');
        }
        if (typeof ctx?.visResultater === 'function') ctx.visResultater();
        if (typeof ctx?.oppdaterSkjema === 'function') ctx.oppdaterSkjema();
        const offlineKey = res.hasOfflineList ? 'species.no_offline_hits' : 'species.offline_birds_only';
        visBoble(
          t(res.source === 'offline_empty' ? offlineKey : 'species.non_bird_offline_err'),
          true
        );
        return;
      }
    }

    if (res.treff.length > 0) {
      const lang = hentBrukerSprak();
      const scored = (res.match?.topMatch && res.match?.candidates?.length)
        ? res.match
        : matchSpeciesTranscript(res.vistTekst || res.query || '', res.treff, {
            lang,
            includeSubtaxa: erUnderartAktivert(),
            month: false,
            seasonalContext: {},
            speciesGroup,
            alwaysPickBest: true,
            minScore: 0,
            maxCandidates: Math.max(12, res.treff.length),
          });
      if (scored?.topMatch) {
        visTaleArtTreff(scored, {
          source: res.source,
          vistTekst: res.vistTekst,
          query: res.query,
          rawSpeciesQuery: firstRaw || res.vistTekst,
          speciesGroup: normaliserArtsgruppeId(scored.topMatch?.item?.speciesGroupId || speciesGroup),
          model: 'web-speech',
        });
      } else {
        const fallbackCands = res.treff.map((item, idx) => ({
          item,
          label: speciesDisplayName(item) || item.taxonName || '',
          confidence: idx === 0 ? 100 : 50,
          score: idx === 0 ? 1 : 0.5,
        }));
        visTaleArtTreff({
          transcript: res.vistTekst || res.query || '',
          topMatch: fallbackCands[0],
          candidates: fallbackCands,
          confidence: fallbackCands[0].confidence,
        }, {
          source: res.source,
          vistTekst: res.vistTekst,
          query: res.query,
          rawSpeciesQuery: firstRaw || res.vistTekst,
          speciesGroup: normaliserArtsgruppeId(res.treff[0]?.speciesGroupId || speciesGroup),
          model: 'web-speech',
        });
      }
      return;
    }

    if (state) {
      if (state.debounceTimer) {
        clearTimeout(state.debounceTimer);
        state.debounceTimer = null;
      }
      state.selectedSpecies = null;
      state.currentResults = [];
      state.activeIndex = -1;
      state.voiceConfirmPending = false;
    }

    if (dom?.input) {
      dom.input.value = res.query;
      dom.input.dataset.pendingClear = 'false';
      delete dom.input.dataset.voiceConfirmPending;
      dom.input.classList.remove('species-selected', 'is-marked', 'field-highlight');
    }
    if (dom?.resultsEl) {
      dom.resultsEl.style.display = '';
    }

    if (typeof ctx?.visResultater === 'function') {
      ctx.visResultater();
    }
    if (typeof ctx?.oppdaterSkjema === 'function') {
      ctx.oppdaterSkjema();
    }
    document.dispatchEvent(new CustomEvent('tale:sokt', { detail: res }));
    visBoble(t('tale.species_not_found', { art: res.vistTekst }), true);
  }

  function startWebSpeechGjenkjenning() {
    clearVoiceLearningContext();
    if (!SpeechRec) {
      visBoble(t('tale.unsupported'), true);
      return;
    }

    const feltVedStart = aktivFelt;
    const rec = new SpeechRec();
    rec.lang = 'nb-NO';
    rec.interimResults = true;
    rec.maxAlternatives = 5;
    rec.continuous = false;

    let ferdigBehandlet = false;
    let haddeFeil = false;
    let sisteAlternativer = [];

    const avsluttTimer = () => {
      if (stoppTimer) {
        clearTimeout(stoppTimer);
        stoppTimer = null;
      }
    };

    rec.onstart = () => {
      settTilstand('opptak');
      visBoble(t('tale.listening'));
    };

    rec.onresult = (event) => {
      const results = event?.results;
      if (!results || !results.length) return;

      const altTekst = [];
      let erEndelig = false;
      for (let i = 0; i < results.length; i += 1) {
        const resItem = results[i];
        if (resItem.isFinal) erEndelig = true;
        for (let j = 0; j < resItem.length; j += 1) {
          const tx = resItem[j]?.transcript;
          if (tx) altTekst.push(tx);
        }
      }
      if (!altTekst.length) return;
      sisteAlternativer = altTekst;

      if (!erEndelig) {
        visBoble(`«${altTekst[0].trim()} …»`);
        return;
      }

      ferdigBehandlet = true;
      avsluttTimer();
      aktivGjenkjenning = null;
      settTilstand('klar');
      void anvendWebSpeechSok(altTekst, feltVedStart);
    };

    rec.onerror = (event) => {
      haddeFeil = true;
      avsluttTimer();
      aktivGjenkjenning = null;
      settTilstand('klar');
      const err = event?.error || '';
      if (err === 'not-allowed' || err === 'service-not-allowed') {
        visBoble(t('tale.no_mic_access'), true);
      } else if (err === 'no-speech') {
        visBoble(t('tale.heard_nothing'), true);
      } else if (err === 'network') {
        visBoble(t('tale.no_response'), true);
      } else if (err !== 'aborted') {
        visBoble(t('tale.failed'), true);
      }
    };

    rec.onend = () => {
      avsluttTimer();
      if (aktivGjenkjenning === rec) {
        aktivGjenkjenning = null;
      }
      settTilstand('klar');
      if (!ferdigBehandlet && !haddeFeil) {
        if (sisteAlternativer.length > 0) {
          ferdigBehandlet = true;
          void anvendWebSpeechSok(sisteAlternativer, feltVedStart);
        } else {
          visBoble(t('tale.heard_nothing'), true);
        }
      }
    };

    aktivGjenkjenning = rec;
    stoppTimer = setTimeout(() => {
      if (aktivGjenkjenning === rec) {
        try { rec.stop(); } catch { /* */ }
      }
    }, MAKS_SEK * 1000);

    try {
      rec.start();
    } catch {
      avsluttTimer();
      aktivGjenkjenning = null;
      settTilstand('klar');
      visBoble(t('tale.no_mic_access'), true);
    }
  }

  const detachPointerEndListeners = () => {
    document.removeEventListener('pointerup', onDocPointerUp, true);
    document.removeEventListener('pointercancel', onDocPointerCancel, true);
  };

  function handlePointerEnd(isCancel) {
    if (!pointerDownAt) return;
    const heldMs = Date.now() - pointerDownAt;
    pointerDownAt = 0;
    ignorerKlikkTil = Date.now() + 450;

    if (whisperStartPending) {
      pendingReleaseAction = isCancel
        ? 'cancel'
        : (heldMs >= HOLD_THRESHOLD_MS ? 'stop' : 'keep');
      return;
    }

    if (!whisperOpptakPaagaar) return;

    if (isCancel) {
      if (heldMs >= HOLD_THRESHOLD_MS) {
        stoppWhisperOpptak();
      } else {
        recorder.cancel();
        whisperOpptakPaagaar = false;
        settTilstand('klar');
        skjulBoble();
      }
      return;
    }

    if (heldMs >= HOLD_THRESHOLD_MS) {
      stoppWhisperOpptak();
    }
  }

  function onDocPointerUp() {
    detachPointerEndListeners();
    handlePointerEnd(false);
  }

  function onDocPointerCancel() {
    detachPointerEndListeners();
    handlePointerEnd(true);
  }

  function finnKnappForFelt(felt) {
    return knapper.find((k) => (k.dataset.taleFelt || 'art') === felt) || knapper[0];
  }

  function handterPointerDown(felt, knappOverride = null) {
    if (taleCleanedUp || !isWhisperModelReady()) return;

    if (whisperPostRollPending) {
      avbrytPostRoll({ cancelRecorder: true, resetUi: false });
    } else if (whisperTenker) {
      return;
    }

    if (whisperStartPending) {
      ignorerKlikkTil = Date.now() + 450;
      if (!pointerDownAt) {
        pendingReleaseAction = 'stop';
      }
      return;
    }

    if (whisperOpptakPaagaar) {
      pointerDownAt = 0;
      pendingReleaseAction = null;
      ignorerKlikkTil = Date.now() + 450;
      detachPointerEndListeners();
      stoppWhisperOpptak();
      return;
    }

    pointerDownAt = Date.now();
    pendingReleaseAction = null;
    aktivKnapp = knappOverride || finnKnappForFelt(felt);
    aktivFelt = felt;
    ignorerKlikkTil = Date.now() + 450;
    detachPointerEndListeners();
    document.addEventListener('pointerup', onDocPointerUp, true);
    document.addEventListener('pointercancel', onDocPointerCancel, true);
    void startWhisperOpptak();
  }

  function handterToggle(felt, knappOverride = null) {
    if (Date.now() < ignorerKlikkTil) {
      ignorerKlikkTil = 0;
      return;
    }
    if (taleCleanedUp || whisperStartPending) return;

    if (whisperPostRollPending) {
      avbrytPostRoll({ cancelRecorder: true, resetUi: false });
    } else if (whisperTenker) {
      return;
    }

    if (isWhisperModelReady()) {
      if (whisperOpptakPaagaar) {
        stoppWhisperOpptak();
        return;
      }
      aktivKnapp = knappOverride || finnKnappForFelt(felt);
      aktivFelt = felt;
      void startWhisperOpptak();
      return;
    }

    if (aktivGjenkjenning) {
      try { aktivGjenkjenning.stop(); } catch { /* */ }
      return;
    }
    aktivKnapp = knappOverride || finnKnappForFelt(felt);
    aktivFelt = felt;
    startWebSpeechGjenkjenning();
  }

  for (const knapp of knapper) {
    knapp.addEventListener('mousedown', (e) => e.preventDefault());
    knapp.addEventListener('contextmenu', (e) => e.preventDefault());

    // Push-to-talk (hald inne > 350 ms og slepp) eller kort trykk (toggle) når NB-Whisper er aktiv
    knapp.addEventListener('pointerdown', (e) => {
      if (typeof e.button === 'number' && e.button !== 0) return;
      handterPointerDown(knapp.dataset.taleFelt || 'art', knapp);
    });

    knapp.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      handterToggle(knapp.dataset.taleFelt || 'art', knapp);
    });
  }

  document.addEventListener('tale:pointerdown', (e) => {
    const felt = e.detail?.felt === 'lokasjon' ? 'lokasjon' : 'art';
    handterPointerDown(felt);
  }, sigOpts);

  document.addEventListener('tale:toggle', (e) => {
    const felt = e.detail?.felt === 'lokasjon' ? 'lokasjon' : 'art';
    handterToggle(felt);
  }, sigOpts);

  function frigjorMikrofonVedPause({ permanent = false } = {}) {
    detachPointerEndListeners();
    pointerDownAt = 0;
    if (whisperStartPending) {
      pendingReleaseAction = 'cancel';
    }
    avbrytPostRoll({ cancelRecorder: true, resetUi: true });
    if (whisperStartPending || whisperOpptakPaagaar || recorder.isRecording()) {
      recorder.cancel();
      whisperOpptakPaagaar = false;
      whisperTenker = false;
      settTilstand('klar');
      skjulBoble();
    }
    if (permanent) {
      taleCleanedUp = true;
      recorder.destroy();
    }
  }

  const erTaleAktivert = () => {
    try {
      return localStorage.getItem('taleKommandoer_v1') !== '0';
    } catch {
      return true;
    }
  };

  const BACKGROUND_WHISPER_TERMINATE_MS = 45000;
  let backgroundTerminateTimer = null;

  function avbrytBakgrunnsTerminering() {
    if (backgroundTerminateTimer !== null) {
      clearTimeout(backgroundTerminateTimer);
      backgroundTerminateTimer = null;
    }
  }

  function planleggBakgrunnsTerminering() {
    avbrytBakgrunnsTerminering();
    if (!isWhisperModelReady()) return;
    backgroundTerminateTimer = setTimeout(() => {
      backgroundTerminateTimer = null;
      if (document.visibilityState === 'hidden') {
        terminateWhisperWorker();
      }
    }, BACKGROUND_WHISPER_TERMINATE_MS);
  }

  document.addEventListener('visibilitychange', () => {
    if (taleCleanedUp) return;
    if (document.visibilityState === 'hidden') {
      frigjorMikrofonVedPause({ permanent: false });
      planleggBakgrunnsTerminering();
    } else if (document.visibilityState === 'visible') {
      avbrytBakgrunnsTerminering();
    }
  }, sigOpts);

  window.addEventListener('pagehide', () => {
    avbrytBakgrunnsTerminering();
    frigjorMikrofonVedPause({ permanent: false });
    if (isWhisperModelReady()) {
      terminateWhisperWorker();
    }
  }, sigOpts);

  if (signal) {
    signal.addEventListener('abort', () => {
      avbrytBakgrunnsTerminering();
      frigjorMikrofonVedPause({ permanent: true });
    }, { once: true });
  }

  // Lat oppvarming: last modellen frå Cache Storage først når brukaren fokuserer
  // artsfeltet eller trykkjer mikrofonen (ikkje ved kvar sideinnlasting).
  const varmOppWhisperLat = () => {
    if (taleCleanedUp || !isWhisperModelReady() || !erTaleAktivert()) return;
    void warmUpWhisperWorker();
  };
  const speciesInputForWarmup = ctx?.dom?.input;
  if (speciesInputForWarmup && typeof speciesInputForWarmup.addEventListener === 'function') {
    speciesInputForWarmup.addEventListener('focus', varmOppWhisperLat, sigOpts);
  }

  settTilstand('klar');

  return {
    destroy: () => frigjorMikrofonVedPause({ permanent: true }),
  };
}
