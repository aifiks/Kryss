/**
 * Artssøk-modul for søk, resultatvisning og artsvalg
 */

import {
  searchSpecies as fetchAoSpecies,
  loadSpeciesGroupsIndex,
  aoAuthHeaders,
  oppdaterAoTokensFraRespons,
} from './api.js';
import * as speciesOffline from './species_offline.js';
import {
  searchOfflineSpecies,
  getNynorskByLatin,
  getSpeciesMeta,
  findBokmalByNynorskTerm,
  searchSpecies,
} from './species_offline.js';
import { speciesDisplayName, loadNynorskArtsnavn, isNynorsk } from './storage.js';
import { sjeldenhetsgruppe } from './species-matcher.js';
import { getCachedRarity, normalizeRarityMessages, resolveRarityDate } from './rarity.js';
import { getNetworkMode, isOfflineMode as isAppOfflineMode } from './offline-db.js';
import { t } from './i18n.js';
import { getActiveSearchGroupIds } from './species-group-prefs.js';
import {
  loadHordalandRules,
  getLoadedHordalandRules,
  getHordalandRarityBadgeInfo,
  resolveHordalandSiteContext,
} from './hordaland-rules.js';

export { searchSpecies };

const SVG_NS = 'http://www.w3.org/2000/svg';
const KOMMUNE_RARITY_STORAGE_KEY = 'ao_kommune_rarity_v1';
const KOMMUNE_RARITY_TTL_MS = 180 * 24 * 60 * 60 * 1000;
const BATCH_DEBOUNCE_MS = 450;
const BATCH_MAX_TAXONS = 6;

const kommuneMemoryCache = new Map(); // '<areaKey>::<weekNo>' -> { entries, ts }
const siteToAreaKey = new Map(); // '<siteId>::<weekNo>' -> areaKey
const preloadedSiteWeeks = new Set();
let batchDebounceTimer = null;
let batchSeq = 0;
let activeListState = null;
let activeListDom = null;
let rarityUpdateListenerBound = false;

function isOfflineForRarity() {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  return isAppOfflineMode();
}

export function isoWeekNo(dateStr) {
  let d;
  if (typeof dateStr === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateStr.trim())) {
    const [y, m, day] = dateStr.trim().split('-').map(Number);
    d = new Date(Date.UTC(y, m - 1, day));
  } else {
    const now = new Date();
    d = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  }
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
}

function loadKommuneStorage() {
  try {
    const raw = localStorage.getItem(KOMMUNE_RARITY_STORAGE_KEY);
    if (!raw) return { buckets: {}, siteMap: {} };
    const parsed = JSON.parse(raw);
    return {
      buckets: parsed && typeof parsed.buckets === 'object' && parsed.buckets ? parsed.buckets : {},
      siteMap: parsed && typeof parsed.siteMap === 'object' && parsed.siteMap ? parsed.siteMap : {},
    };
  } catch {
    return { buckets: {}, siteMap: {} };
  }
}

function saveKommuneStorage(store) {
  try {
    localStorage.setItem(KOMMUNE_RARITY_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // localStorage full eller utilgjengeleg — behald minne-cachen
  }
}

function mergeKommuneEntries(siteId, areaKey, weekNo, entries) {
  if (!areaKey || !weekNo || !entries || typeof entries !== 'object') return;
  const bucketKey = `${areaKey}::${weekNo}`;
  const now = Date.now();
  const existing = kommuneMemoryCache.get(bucketKey);
  const mergedEntries = { ...(existing ? existing.entries : {}), ...entries };
  kommuneMemoryCache.set(bucketKey, { entries: mergedEntries, ts: now });
  if (siteId) {
    siteToAreaKey.set(`${siteId}::${weekNo}`, areaKey);
  }

  const store = loadKommuneStorage();
  const prevBucket = store.buckets[bucketKey];
  store.buckets[bucketKey] = {
    entries: { ...(prevBucket && prevBucket.entries ? prevBucket.entries : {}), ...entries },
    ts: now,
  };
  if (siteId) {
    store.siteMap[`${siteId}::${weekNo}`] = areaKey;
  }
  saveKommuneStorage(store);
  if (typeof document !== 'undefined' && typeof CustomEvent === 'function') {
    try {
      document.dispatchEvent(new CustomEvent('ao:rarity-updated', {
        detail: { siteId, areaKey, weekNo },
      }));
    } catch {
      // ignorer
    }
  }
}

function getKommuneCachedEntry(taxonId, state) {
  if (!taxonId || !state || !state.currentPlaceId) return undefined;
  const dateStr = resolveRarityDate(state);
  const weekNo = isoWeekNo(dateStr);
  const siteWeekKey = `${state.currentPlaceId}::${weekNo}`;

  let areaKey = siteToAreaKey.get(siteWeekKey);
  let store = null;
  if (!areaKey) {
    store = loadKommuneStorage();
    areaKey = store.siteMap[siteWeekKey];
    if (areaKey) siteToAreaKey.set(siteWeekKey, areaKey);
  }
  if (!areaKey) return undefined;

  const bucketKey = `${areaKey}::${weekNo}`;
  const now = Date.now();
  let bucket = kommuneMemoryCache.get(bucketKey);
  if (!bucket) {
    if (!store) store = loadKommuneStorage();
    const storedBucket = store.buckets[bucketKey];
    if (storedBucket && typeof storedBucket.ts === 'number' && now - storedBucket.ts <= KOMMUNE_RARITY_TTL_MS) {
      bucket = storedBucket;
      kommuneMemoryCache.set(bucketKey, bucket);
    }
  } else if (now - bucket.ts > KOMMUNE_RARITY_TTL_MS) {
    kommuneMemoryCache.delete(bucketKey);
    return undefined;
  }

  if (!bucket || !bucket.entries) return undefined;
  const tidKey = String(taxonId);
  if (!Object.prototype.hasOwnProperty.call(bucket.entries, tidKey)) return undefined;
  return bucket.entries[tidKey];
}

/**
 * Førehandslast cacha kommune-sjeldenheit når lokalitet blir vald eller ved oppstart.
 */
export async function preloadKommuneRarity(state) {
  const mode = isOfflineForRarity() ? 'offline' : getNetworkMode();
  if (mode !== 'hybrid' && resolveHordalandSiteContext(state).inHordaland) {
    loadHordalandRules().catch(() => {});
  }
  const siteId = state && state.currentPlaceId;
  if (!siteId || isOfflineForRarity() || typeof fetch !== 'function') return;
  const dateStr = resolveRarityDate(state);
  if (!dateStr) return;
  const weekNo = isoWeekNo(dateStr);
  const siteWeekKey = `${siteId}::${weekNo}`;
  if (preloadedSiteWeeks.has(siteWeekKey)) return;
  preloadedSiteWeeks.add(siteWeekKey);

  try {
    const url = `/api/ao-rarity-kommune?siteId=${encodeURIComponent(siteId)}&date=${encodeURIComponent(dateStr)}`;
    const resp = await fetch(url);
    if (!resp || !resp.ok) return;
    const data = await resp.json();
    if (data && data.areaKey && data.entries) {
      mergeKommuneEntries(siteId, data.areaKey, data.weekNo || weekNo, data.entries);
    }
  } catch {
    // Stille no-op — prøv att seinare ved behov
    preloadedSiteWeeks.delete(siteWeekKey);
  }
}

function createRaritySvg(level) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('width', '18');
  svg.setAttribute('height', '18');
  svg.setAttribute('aria-hidden', 'true');

  if (level === 'rare') {
    const tri = document.createElementNS(SVG_NS, 'path');
    tri.setAttribute('d', 'M10 2 L19 17.5 H1 Z');
    tri.setAttribute('fill', '#facc15');
    tri.setAttribute('stroke', '#ca8a04');
    tri.setAttribute('stroke-width', '1.2');
    tri.setAttribute('stroke-linejoin', 'round');

    const stem = document.createElementNS(SVG_NS, 'rect');
    stem.setAttribute('x', '9.1');
    stem.setAttribute('y', '7.2');
    stem.setAttribute('width', '1.8');
    stem.setAttribute('height', '5.8');
    stem.setAttribute('rx', '0.9');
    stem.setAttribute('fill', '#1c1917');

    const dot = document.createElementNS(SVG_NS, 'circle');
    dot.setAttribute('cx', '10');
    dot.setAttribute('cy', '15');
    dot.setAttribute('r', '1.05');
    dot.setAttribute('fill', '#1c1917');

    svg.append(tri, stem, dot);
    return svg;
  }

  const circle = document.createElementNS(SVG_NS, 'circle');
  circle.setAttribute('cx', '10');
  circle.setAttribute('cy', '10');
  circle.setAttribute('r', '9');
  circle.setAttribute('fill', '#0284c7');

  const stem = document.createElementNS(SVG_NS, 'rect');
  stem.setAttribute('x', '9');
  stem.setAttribute('y', '8.2');
  stem.setAttribute('width', '2');
  stem.setAttribute('height', '6.8');
  stem.setAttribute('rx', '1');
  stem.setAttribute('fill', '#ffffff');

  const dot = document.createElementNS(SVG_NS, 'circle');
  dot.setAttribute('cx', '10');
  dot.setAttribute('cy', '5.5');
  dot.setAttribute('r', '1.2');
  dot.setAttribute('fill', '#ffffff');

  svg.append(circle, stem, dot);
  return svg;
}

function messageLabel(msg, fallback) {
  if (!msg) return fallback;
  if (typeof msg === 'string') return msg.trim() || fallback;
  return String(msg.Header ?? msg.header ?? msg.Body ?? msg.body ?? '').trim() || fallback;
}

/**
 * Finn sjeldenheitsmerke for ein art i søkelista:
 * 1. Kommune-cache (inkl. negativ cache -> null utan nasjonal fallback)
 * 2. Lokalitetsspesifikk AO-cache (rarity.js)
 * 3. Nasjonalt funntal (sjeldenhetsgruppe) når arten ikkje finst i kommune-cachen enno
 */
export function getSpeciesRarityBadgeInfo(item, state = null) {
  if (!item || item.erGruppe) return null;

  const nn = isNynorsk();
  const taxonId = item.taxonId ?? item.id;
  const dateStr = resolveRarityDate(state);
  const cached = (taxonId && state && state.currentPlaceId && dateStr)
    ? getCachedRarity(taxonId, state.currentPlaceId, dateStr, state)
    : null;
  const cachedNorm = cached ? normalizeRarityMessages(cached.warning, cached.information) : null;

  if (taxonId && state && state.currentPlaceId) {
    const kommuneEntry = getKommuneCachedEntry(taxonId, state);
    if (kommuneEntry !== undefined) {
      if (!kommuneEntry) return null;
      const kommuneNorm = normalizeRarityMessages(kommuneEntry.warning, kommuneEntry.information);
      if (kommuneNorm.warning) {
        return {
          level: 'rare',
          label: messageLabel(kommuneNorm.warning, nn ? 'Sjeldan art' : 'Sjelden art'),
        };
      }
      if (kommuneNorm.information) {
        return {
          level: 'scarce',
          label: messageLabel(kommuneNorm.information, nn ? 'Sparsam art' : 'Sparsom art'),
        };
      }
      return null;
    }

    if (cached && !cached.isStale && cachedNorm) {
      if (cachedNorm.warning) {
        return {
          level: 'rare',
          label: messageLabel(cachedNorm.warning, nn ? 'Sjeldan art' : 'Sjelden art'),
        };
      }
      if (cachedNorm.information) {
        return {
          level: 'scarce',
          label: messageLabel(cachedNorm.information, nn ? 'Sparsam art' : 'Sparsom art'),
        };
      }
    }
  }

  const mode = isOfflineForRarity() ? 'offline' : getNetworkMode();
  if (mode !== 'hybrid' && String(state?.selectedSpeciesGroup || '8') === '8') {
    const hordalandBadge = getHordalandRarityBadgeInfo(item, state, dateStr);
    if (hordalandBadge !== undefined) {
      return hordalandBadge;
    }
  }

  if (cached && cachedNorm) {
    if (cachedNorm.warning) {
      return {
        level: 'rare',
        label: messageLabel(cachedNorm.warning, nn ? 'Sjeldan art' : 'Sjelden art'),
      };
    }
    if (cachedNorm.information) {
      return {
        level: 'scarce',
        label: messageLabel(cachedNorm.information, nn ? 'Sparsam art' : 'Sparsom art'),
      };
    }
  }

  // Underartar manglar ofte eige funntal (antallFunn: 0) sjølv for vanlege artar
  if (item.isSub && !(typeof item.antallFunn === 'number' && item.antallFunn > 0)) {
    return null;
  }

  const group = sjeldenhetsgruppe(item);
  if (group === 2) {
    return { level: 'rare', label: nn ? 'Sjeldan art' : 'Sjelden art' };
  }
  if (group === 1) {
    return { level: 'scarce', label: nn ? 'Sparsam art' : 'Sparsom art' };
  }
  return null;
}

async function resolveOfflineSpeciesFile(speciesGroup) {
  const gid = String(speciesGroup || '8').trim() || '8';
  if (gid === '8') return '/data/norske_arter.json';
  try {
    const index = await loadSpeciesGroupsIndex();
    const meta = (index?.groups || []).find((g) => String(g?.id) === gid);
    if (meta?.hasOfflineSpecies && meta?.speciesFile) {
      return meta.speciesFile;
    }
  } catch {
    // Ingen lokal artsfil registrert for denne gruppa
  }
  return null;
}

async function resolveSpeciesGroupMetaMap() {
  const map = new Map();
  try {
    const index = await loadSpeciesGroupsIndex();
    for (const g of index?.groups || []) {
      if (g && g.id != null) {
        map.set(String(g.id).trim(), g);
      }
    }
  } catch {
    // Ignorer dersom index.json ikkje er tilgjengeleg i testmiljø
  }
  return map;
}

export function updateSubtaxaCheckboxState() {
  const subtaxaCheckbox = document.getElementById('include-subtaxa');
  const subtaxaWarning = document.getElementById('subtaxa-offline-warning');
  if (subtaxaCheckbox) {
    subtaxaCheckbox.disabled = false;
  }
  if (subtaxaWarning) {
    subtaxaWarning.style.display = 'none';
  }
}

function appendOrUpdateBadge(div, item, state) {
  const existing = div.querySelector('.species-rarity-badge');
  if (existing) existing.remove();
  const badgeInfo = getSpeciesRarityBadgeInfo(item, state);
  if (badgeInfo) {
    const badge = document.createElement('span');
    badge.className = `species-rarity-badge is-${badgeInfo.level}`;
    badge.setAttribute('role', 'img');
    badge.setAttribute('aria-label', badgeInfo.label);
    badge.title = badgeInfo.label;
    badge.appendChild(createRaritySvg(badgeInfo.level));
    div.appendChild(badge);
  }
}

export function buildSpeciesResultItem(item, isSelected, onSelect, state = null) {
  const div = document.createElement('div');
  div.className = 'result-item';
  div.setAttribute('role', 'option');
  div.setAttribute('aria-selected', isSelected ? 'true' : 'false');
  const tid = item && (item.taxonId ?? item.id);
  if (tid != null) {
    div.dataset.taxonId = String(tid);
  }

  const row = document.createElement('div');
  row.className = 'result-name-row';

  if (item._showGroupIcon && item._groupIcon) {
    const groupSpan = document.createElement('span');
    groupSpan.className = 'result-group-icon';
    groupSpan.setAttribute('aria-hidden', 'true');
    groupSpan.textContent = item._groupIcon;
    if (item._groupName) {
      groupSpan.title = item._groupName;
    }
    row.appendChild(groupSpan);
  }

  const nameSpan = document.createElement('span');
  nameSpan.className = 'result-name';
  nameSpan.textContent = speciesDisplayName(item) || item.norwegian || '(ukjent navn)';
  row.appendChild(nameSpan);

  if (item.scientificName || item.latin) {
    const sciSpan = document.createElement('span');
    sciSpan.className = 'result-sci';
    sciSpan.textContent = item.scientificName || item.latin;
    row.appendChild(sciSpan);
  }

  div.appendChild(row);
  if (Number.isFinite(item?._taleConfidence)) {
    const confSpan = document.createElement('span');
    confSpan.className = 'result-confidence';
    confSpan.textContent = `${Math.round(item._taleConfidence)}%`;
    div.appendChild(confSpan);
  }
  appendOrUpdateBadge(div, item, state);

  div.tabIndex = 0;
  div.addEventListener('click', onSelect);
  div.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onSelect();
    }
  });

  return div;
}

function refreshOpenBadges(state, dom) {
  if (!dom || !dom.resultsEl || !state || !Array.isArray(state.currentResults) || !state.currentResults.length) {
    return;
  }
  const byTaxonId = new Map();
  for (const it of state.currentResults) {
    if (!it) continue;
    const tid = it.taxonId ?? it.id;
    if (tid != null) byTaxonId.set(String(tid), it);
  }
  dom.resultsEl.querySelectorAll('.result-item[data-taxon-id]').forEach((el) => {
    const it = byTaxonId.get(el.dataset.taxonId);
    if (it) appendOrUpdateBadge(el, it, state);
  });
}

function ensureRarityUpdateListener() {
  if (rarityUpdateListenerBound || typeof document === 'undefined') return;
  rarityUpdateListenerBound = true;
  document.addEventListener('ao:rarity-updated', () => {
    refreshOpenBadges(activeListState, activeListDom);
  });
}

function scheduleBatchRarityCheck(state, dom) {
  if (batchDebounceTimer) {
    clearTimeout(batchDebounceTimer);
    batchDebounceTimer = null;
  }
  const siteId = state && state.currentPlaceId;
  if (!siteId || isOfflineForRarity() || typeof fetch !== 'function') return;
  if (!state.currentResults || !state.currentResults.length) return;

  const dateStr = resolveRarityDate(state);
  const weekNo = isoWeekNo(dateStr);
  const missingIds = [];
  const seen = new Set();
  for (const item of state.currentResults) {
    if (!item || item.erGruppe) continue;
    const tid = Number(item.taxonId ?? item.id);
    if (!Number.isInteger(tid) || tid <= 0 || seen.has(tid)) continue;
    seen.add(tid);
    if (getKommuneCachedEntry(tid, state) !== undefined) continue;
    const localCached = dateStr ? getCachedRarity(tid, siteId, dateStr, state) : null;
    if (localCached && !localCached.isStale) continue;
    missingIds.push(tid);
    if (missingIds.length >= BATCH_MAX_TAXONS) break;
  }
  if (!missingIds.length) return;

  const seq = ++batchSeq;

  batchDebounceTimer = setTimeout(async () => {
    if (seq !== batchSeq || isOfflineForRarity()) return;
    try {
      const headers = {
        'Content-Type': 'application/json',
        ...aoAuthHeaders(),
      };
      const resp = await fetch('/api/ao-rarity-batch', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          siteId,
          date: dateStr,
          taxonIds: missingIds,
        }),
      });
      if (!resp || !resp.ok) return;
      const data = await resp.json();
      if (!data || typeof data !== 'object') return;
      oppdaterAoTokensFraRespons(data);
      if (data.areaKey && data.entries) {
        mergeKommuneEntries(siteId, data.areaKey, data.weekNo || weekNo, data.entries);
      } else {
        refreshOpenBadges(state, dom);
      }
    } catch {
      // Stille no-op ved nettverksfeil
    }
  }, BATCH_DEBOUNCE_MS);
}

export function renderResults(state, dom) {
  activeListState = state;
  activeListDom = dom;
  ensureRarityUpdateListener();
  dom.resultsEl.innerHTML = '';

  if (!state.currentResults.length) {
    if (batchDebounceTimer) {
      clearTimeout(batchDebounceTimer);
      batchDebounceTimer = null;
    }
    dom.resultCount.textContent = '0 treff';
    return;
  }

  state.currentResults.forEach((item, index) => {
    const div = buildSpeciesResultItem(
      item,
      index === state.activeIndex,
      () => {
        chooseItem(index, state, dom, state._callbacks, { confirmedFromList: true });
      },
      state
    );
    dom.resultsEl.appendChild(div);
  });

  dom.resultCount.textContent = `${state.currentResults.length} treff`;
  const mode = isOfflineForRarity() ? 'offline' : getNetworkMode();
  if (mode !== 'hybrid' && !getLoadedHordalandRules() && String(state?.selectedSpeciesGroup || '8') === '8' && resolveHordalandSiteContext(state).inHordaland) {
    loadHordalandRules().then((loaded) => {
      if (!loaded || !dom.resultsEl || !Array.isArray(state.currentResults)) return;
      refreshOpenBadges(state, dom);
    }).catch(() => {});
  }
  scheduleBatchRarityCheck(state, dom);
}

export function chooseItem(index, state, dom, callbacks, options = {}) {
  const { preserveResults = false, confirmedFromList = false } = options || {};
  const item = state.currentResults[index] || options?.item;
  if (!item) return;

  if (state.debounceTimer) {
    clearTimeout(state.debounceTimer);
    state.debounceTimer = null;
  }

  const wasVoiceConfirmPending = Boolean(
    state.voiceConfirmPending ||
    dom?.input?.dataset?.voiceConfirmPending === 'true'
  );
  // Berre aktive trykk på ei rad i resultatlista frå talesøk gjeld som stadfesta talelæring.
  const isVoiceListItem = Boolean(
    confirmedFromList &&
    !preserveResults &&
    (wasVoiceConfirmPending || item?._taleSearchId != null)
  );

  state.selectedSpecies = item;

  const itemGid = item?.speciesGroupId != null ? String(item.speciesGroupId).trim() : '';
  const currentGid = String(state?.selectedSpeciesGroup || '').trim();
  const didSwitch = Boolean(itemGid && /^\d+$/.test(itemGid) && currentGid && itemGid !== currentGid);
  if (didSwitch) {
    callbacks?.onSpeciesGroupSwitch?.(itemGid, item);
  } else {
    callbacks?.onSpeciesSelected?.(item, itemGid || currentGid);
  }

  // Viser displayName (nynorsk hvis valgt), men item.taxonName forblir
  // uendret bokmål - det er DET som faktisk havner i state.selectedSpecies
  // og til slutt sendes til AO, uavhengig av hva som står i feltet her.
  dom.input.value = speciesDisplayName(item);
  dom.input.classList.add('species-selected');
  try {
    document.dispatchEvent(new CustomEvent('species:selected', {
      detail: {
        species: item,
        confirmedFromList: Boolean(confirmedFromList),
        fromVoiceSearch: isVoiceListItem,
        taleSearchId: item?._taleSearchId ?? null,
      },
    }));
  } catch { /* Ignorer i miljø utan CustomEvent. */ }

  if (!preserveResults) {
    state.voiceConfirmPending = false;
    if (dom?.input) {
      delete dom.input.dataset.voiceConfirmPending;
    }
    state.currentResults = [];
    state.activeIndex = -1;
    dom.resultsEl.innerHTML = '';
    dom.resultsEl.style.display = 'none';

    setTimeout(() => {
      dom.resultsEl.style.display = '';
    }, 200);
  }

  // Sticky «ukjent antall» fra forrige registrering (se observation-commit.js):
  // ikke forhåndsfyll '1' i et felt brukeren bevisst har erklært irrelevant.
  const utenAntall = !!(dom.countUnknownCheckbox && dom.countUnknownCheckbox.checked);
  dom.countInput.disabled = utenAntall;
  if (utenAntall) {
    dom.countInput.value = '';
  } else {
    dom.countInput.value = '1';
    dom.countInput.dataset.isDefault = '1';
    if (!preserveResults && !(document.body && document.body.classList.contains('layout-tommel'))) {
      dom.countInput.focus();
    }
    dom.countInput.classList.remove('focus-flash');
    void dom.countInput.offsetWidth;
    dom.countInput.classList.add('focus-flash');
  }

  // Første siffer erstatter default-verdien
  dom.countInput.addEventListener('keydown', function defaultHandler(e) {
    if (dom.countInput.dataset.isDefault && e.key >= '0' && e.key <= '9') {
      dom.countInput.value = '';
      delete dom.countInput.dataset.isDefault;
      dom.countInput.removeEventListener('keydown', defaultHandler);
    } else if (e.key === 'Enter' || e.key === 'Tab' || e.key === 'Backspace') {
      delete dom.countInput.dataset.isDefault;
      dom.countInput.removeEventListener('keydown', defaultHandler);
    }
  });

  dom.countInput.addEventListener('keydown', function handler(e) {
    if ((e.key === 'Enter' || e.key === 'Tab') && dom.countInput.value.trim()) {
      setTimeout(() => {
        dom.activitySelect.classList.remove('focus-flash');
        void dom.activitySelect.offsetWidth;
        dom.activitySelect.classList.add('focus-flash');
      }, 0);
      dom.countInput.removeEventListener('keydown', handler);
    }
  });

  if (dom.activitySelect) {
    dom.activitySelect.disabled = false;
  }
  if (dom.activitySubmitBtn) {
    dom.activitySubmitBtn.disabled = false;
  }

  if (dom.ageSelect) {
    dom.ageSelect.disabled = false;
  }
  if (dom.genderSelect) {
    dom.genderSelect.disabled = false;
  }

  if (!preserveResults && utenAntall && dom.activitySelect) {
    dom.activitySelect.focus();
  }

  callbacks?.updateSectionStates?.();
}

/**
 * Berik rå søkeresultat frå Artsobservasjonar med nynorsknamn, antallFunn og
 * relasjonskobling (parentId / isSub) for underartar.
 * For andre artsgrupper enn fugl ('8') hoppes oppslag i fuglebasen (norske_arter.json) over,
 * og eventuelle treff med annen speciesGroupId filtreres bort.
 *
 * @param {Array<object>} data
 * @param {{ speciesGroup?: string }} [options]
 * @returns {Promise<Array<object>>}
 */
export async function enrichAoSpeciesResults(data, options = {}) {
  if (!Array.isArray(data) || data.length === 0) return [];
  const gruppe = String(options.speciesGroup || '8').trim() || '8';
  const erFugl = gruppe === '8';

  const scopedData = data.filter((item) => {
    if (!item) return false;
    if (item.speciesGroupId == null || String(item.speciesGroupId).trim() === '') return true;
    return String(item.speciesGroupId).trim() === gruppe;
  });
  if (scopedData.length === 0) return [];

  // Indekser hovudartar i AO-svaret på vitskapleg binom (t.d. "turdus iliacus" -> "4547")
  const aoParentIdByBinomial = new Map();
  for (const item of scopedData) {
    const rawText = item.scientificNameHtml || item.scientificName || item.latin || '';
    const isHybrid = /\s+x\s+/i.test(rawText) || /\s+x\s+/i.test(item.taxonName || '');
    if (isHybrid) continue;

    const cleanLat = rawText
      .replace(/<[^>]+>/g, '')
      .replace(/\b(?:subsp|ssp)\.?\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
    const words = cleanLat.split(/\s+/).filter(Boolean);
    const isSubInAo =
      /\b(?:subsp|ssp)\b/i.test(rawText) ||
      /,\s*underarten\s+/i.test(item.taxonName || '') ||
      words.length >= 3;
    if (!isSubInAo && words.length === 2 && (item.taxonId ?? item.id) !== undefined) {
      aoParentIdByBinomial.set(`${words[0]} ${words[1]}`, item.taxonId ?? item.id);
    }
  }

  return Promise.all(
    scopedData.map(async (item) => {
      const rawSci = item.scientificNameHtml || item.scientificName || item.latin || '';
      const latin = rawSci
        .replace(/<[^>]+>/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      const isHybrid = /\s+x\s+/i.test(latin) || /\s+x\s+/i.test(item.taxonName || '');
      const cleanLatinWords = latin
        .replace(/\b(?:subsp|ssp)\.?\b/gi, ' ')
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean);

      // norske_arter.json inneholder kun fugl — aldri bruk den til metadata/nynorsk for andre artsgrupper.
      const meta = erFugl ? await getSpeciesMeta(latin, item.taxonName) : {};
      const isSub =
        !isHybrid &&
        Boolean(
          item.isSub ||
            meta.isSub ||
            /\b(?:subsp|ssp)\b/i.test(rawSci) ||
            /,\s*underarten\s+/i.test(item.taxonName || '') ||
            cleanLatinWords.length >= 3
        );

      const nynorsk = erFugl
        ? (meta.nameNno || meta.nynorsk || (latin ? await getNynorskByLatin(latin) : null))
        : (item.nynorsk || item.nameNno || null);
      const enrichedItem = {
        ...item,
        id: item.id ?? item.taxonId ?? meta.id,
        taxonId: item.taxonId ?? item.id ?? meta.taxonId,
        ...(latin && !item.scientificName ? { scientificName: latin } : {}),
        isSub,
        nynorsk,
        nameNno: nynorsk,
        nameNob: item.nameNob || item.taxonName || meta.nameNob,
      };

      if (isSub) {
        const binomialKey =
          cleanLatinWords.length >= 2 ? `${cleanLatinWords[0]} ${cleanLatinWords[1]}` : '';
        const parentId =
          item.parentId ??
          meta.parentId ??
          (binomialKey ? aoParentIdByBinomial.get(binomialKey) : undefined);
        if (parentId !== undefined && parentId !== null) {
          enrichedItem.parentId = parentId;
        }
      }

      if (typeof meta.antallFunn === 'number') {
        enrichedItem.antallFunn = meta.antallFunn;
      }

      return enrichedItem;
    })
  );
}

function mapOfflineResults(offline) {
  return offline.map((s) => ({
    ...s,
    taxonName: s.taxonName,
    nynorsk: s.nynorsk,
    nameNno: s.nameNno ?? s.nynorsk,
    nameNob: s.nameNob ?? s.taxonName,
    scientificName: s.scientificName,
    antallFunn: s.antallFunn,
    source: 'offline',
  }));
}

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms)),
  ]);
}

const MAX_MULTI_GROUP_ARTSTREFF = 25;
const MIN_PER_GROUP_IN_MULTI = 2;

/**
 * Kombiner, avdupliser og ranger søkeresultat på tvers av fleire artsgrupper.
 * Sikrar at alle artsgrupper med treff kjem med sjølv om éi gruppe har mange artar.
 *
 * @param {string} q
 * @param {Array<object>} combined
 * @param {string} userLanguage
 * @returns {Array<object>}
 */
function combineAndRankMultiGroupResults(q, combined, userLanguage) {
  if (!combined.length) return [];

  const deduped = [];
  const seen = new Set();
  for (const item of combined) {
    if (!item) continue;
    const gid = String(item.speciesGroupId || '');
    const key = `${gid}::${item.taxonId ?? item.id ?? (item.scientificName || item.taxonName || '').toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(item);
  }

  const ranked = searchSpecies(q, deduped, userLanguage);
  const artstreff = ranked.filter((x) => !x.erGruppe);
  const grupper = ranked.filter((x) => x.erGruppe);

  let valdeArter;
  if (artstreff.length <= MAX_MULTI_GROUP_ARTSTREFF) {
    valdeArter = artstreff;
  } else {
    valdeArter = artstreff.slice(0, MAX_MULTI_GROUP_ARTSTREFF);
    const valdeSet = new Set(valdeArter);
    // Sikra at kvar artsgruppe som faktisk gav treff får med minst dei beste treffa sine
    const treffPerGruppe = new Map();
    for (const item of artstreff) {
      const gid = String(item.speciesGroupId || '');
      if (!treffPerGruppe.has(gid)) treffPerGruppe.set(gid, []);
      treffPerGruppe.get(gid).push(item);
    }
    const ekstra = [];
    for (const [, gruppeTreff] of treffPerGruppe) {
      const allereieMed = gruppeTreff.filter((x) => valdeSet.has(x)).length;
      if (allereieMed < MIN_PER_GROUP_IN_MULTI) {
        for (const kandidat of gruppeTreff) {
          if (valdeSet.has(kandidat)) continue;
          ekstra.push(kandidat);
          valdeSet.add(kandidat);
          if (gruppeTreff.filter((x) => valdeSet.has(x)).length >= MIN_PER_GROUP_IN_MULTI) break;
        }
      }
    }
    if (ekstra.length) {
      valdeArter = searchSpecies(q, [...valdeArter, ...ekstra], userLanguage);
    }
  }

  const ubestemte = grupper.filter((x) => x.gruppeType === 'ubestemt').slice(0, 2);
  const familiar = grupper.filter((x) => x.gruppeType !== 'ubestemt').slice(0, 1);
  return [...valdeArter, ...ubestemte, ...familiar];
}

/**
 * Felles artssøk-motor for både vanleg rapportering og redigeringsmodalar:
 * søkjer lokal artsliste først (for fugl og grupper med lokal liste), fell tilbake til
 * Artsobservasjoner ved behov, omset nynorske søketermer og berikar/rangerer resultata likt.
 * Støttar søk i fleire artsgrupper samtidig via `options.speciesGroups`.
 *
 * @param {string} term
 * @param {object} [options]
 * @param {boolean} [options.includeSubtaxa=false]
 * @param {boolean} [options.forceOffline]
 * @param {'nb'|'nn'} [options.userLanguage]
 * @param {string} [options.speciesGroup='8']
 * @param {string[]} [options.speciesGroups]
 * @param {() => void} [options.onAoStart]
 * @param {(item: object) => boolean} [options.offlineFilter]
 * @returns {Promise<{results: Array<object>, source: 'short'|'offline'|'offline_empty'|'ao'|'offline_fallback'|'non_bird_error', error?: Error, multiGroup?: boolean}>}
 */
export async function sokArter(term, options = {}) {
  const q = (term || '').trim();
  if (q.length < 1) {
    return { results: [], source: 'short' };
  }

  const includeSubtaxa = Boolean(options.includeSubtaxa);
  const forceOffline =
    options.forceOffline !== undefined
      ? Boolean(options.forceOffline)
      : localStorage.getItem('forceOfflineSpecies') === '1';
  const userLanguage = options.userLanguage || (loadNynorskArtsnavn() ? 'nn' : 'nb');
  const offlineFilter = typeof options.offlineFilter === 'function' ? options.offlineFilter : null;

  const filterOffline = (rawList) => {
    const mapped = mapOfflineResults(rawList);
    return offlineFilter ? mapped.filter(offlineFilter) : mapped;
  };

  // Normaliser fleirval-artsgrupper dersom fleire er oppgitt
  const normalizedGroups = Array.isArray(options.speciesGroups)
    ? [...new Set(options.speciesGroups.map((g) => String(g ?? '').trim()).filter(Boolean))]
    : null;

  if (normalizedGroups && normalizedGroups.length > 1) {
    const groupMetaMap = await resolveSpeciesGroupMetaMap();
    const nn = userLanguage === 'nn';

    const perGroupResults = await Promise.all(
      normalizedGroups.map(async (gid) => {
        const meta = groupMetaMap.get(gid) || null;
        const groupIcon = meta?.icon || (gid === '8' ? '🦉' : '');
        const groupName = meta ? (nn ? (meta.nameNn || meta.nameNb) : (meta.nameNb || meta.nameNn)) : '';
        const tagItem = (item) => ({
          ...item,
          speciesGroupId: String(item.speciesGroupId || gid),
          ...(groupIcon ? { _groupIcon: groupIcon, _groupName: groupName, _showGroupIcon: true } : {}),
        });

        try {
          if (gid === '8') {
            const birds = filterOffline(await searchOfflineSpecies(q, includeSubtaxa, userLanguage));
            return birds.map(tagItem);
          }

          const gFile = meta?.hasOfflineSpecies && meta?.speciesFile
            ? meta.speciesFile
            : await resolveOfflineSpeciesFile(gid);

          if (gFile && typeof speciesOffline.searchOfflineGroupSpecies === 'function') {
            const localHits = filterOffline(
              await speciesOffline.searchOfflineGroupSpecies(gid, q, includeSubtaxa, userLanguage, { speciesFile: gFile })
            );
            return localHits.map(tagItem);
          }

          if (!forceOffline && q.length >= 2) {
            const aoData = await withTimeout(fetchAoSpecies(q, includeSubtaxa, gid), 10000);
            const enriched = await enrichAoSpeciesResults(aoData, { speciesGroup: gid });
            return enriched.map(tagItem);
          }
        } catch {
          // Éi gruppe som feilar skal aldri stoppa søk i dei andre gruppene
        }
        return [];
      })
    );

    const combined = perGroupResults.flat();
    const ranked = combineAndRankMultiGroupResults(q, combined, userLanguage);
    return {
      results: ranked,
      source: ranked.length ? 'offline' : 'offline_empty',
      hasOfflineList: true,
      multiGroup: true,
    };
  }

  const speciesGroup = (normalizedGroups && normalizedGroups.length === 1)
    ? normalizedGroups[0]
    : String(options.speciesGroup || '8');
  const erFugl = speciesGroup === '8';
  const speciesFile = erFugl ? '/data/norske_arter.json' : await resolveOfflineSpeciesFile(speciesGroup);
  const hasOfflineList = Boolean(speciesFile);

  if (erFugl) {
    // Fuglesøk skal haldast strengt til Norgeslista (norske_arter.json) —
    // aldri falla tilbake til eksternt AO-/Artskart-søk med utanlandske artar.
    const lokale = filterOffline(await searchOfflineSpecies(q, includeSubtaxa, userLanguage));
    return {
      results: lokale,
      source: lokale.length ? 'offline' : 'offline_empty',
      hasOfflineList: true,
    };
  }
  if (speciesFile && typeof speciesOffline.searchOfflineGroupSpecies === 'function') {
    const lokale = filterOffline(
      await speciesOffline.searchOfflineGroupSpecies(speciesGroup, q, includeSubtaxa, userLanguage, { speciesFile })
    );
    if (lokale.length) {
      return { results: lokale, source: 'offline', hasOfflineList: true };
    }
  }

  if (forceOffline) {
    return { results: [], source: 'offline_empty', hasOfflineList };
  }

  // Eksternt AO-søk krever fortsatt minst 2 tegn for å unngå unødvendig trafikk
  if (q.length < 2) {
    return { results: [], source: 'short', hasOfflineList };
  }

  if (typeof options.onAoStart === 'function') {
    options.onAoStart();
  }

  try {
    const data = await withTimeout(fetchAoSpecies(q, includeSubtaxa, speciesGroup), 10000);

    // AO sitt eget søk har ikke nynorsk-synonymer på underarter (gjelder fugl).
    if (erFugl) {
      try {
        const nynorskMatches = await findBokmalByNynorskTerm(q);
        const existingNames = new Set(data.map((d) => (d.taxonName || '').toLowerCase()));
        const qLower = q.toLowerCase();
        const extraTerms = nynorskMatches.filter((name) => {
          const nameLower = name.toLowerCase();
          if (!existingNames.has(nameLower)) return true;
          return includeSubtaxa && !nameLower.includes(qLower);
        });
        if (extraTerms.length) {
          const extraResultsArrays = await Promise.all(
            extraTerms.map((name) => fetchAoSpecies(name, includeSubtaxa, speciesGroup).catch(() => []))
          );
          const seenIds = new Set(data.map((d) => String(d.taxonId ?? d.id)));
          for (const extra of extraResultsArrays.flat()) {
            const extraKey = String(extra.taxonId ?? extra.id);
            if (!seenIds.has(extraKey)) {
              data.push(extra);
              seenIds.add(extraKey);
            }
          }
        }
      } catch (e) {
        console.warn('Nynorsk-oversettelse av søketerm feilet, fortsetter uten:', e);
      }
    }

    const enriched = await enrichAoSpeciesResults(data, { speciesGroup });
    const ranked = searchSpecies(q, enriched, userLanguage);
    return { results: ranked, source: 'ao', hasOfflineList };
  } catch (err) {
    if (erFugl) {
      const offline = filterOffline(await searchOfflineSpecies(q, includeSubtaxa, userLanguage));
      return { results: offline, source: 'offline_fallback', hasOfflineList: true, error: err };
    }
    if (speciesFile && typeof speciesOffline.searchOfflineGroupSpecies === 'function') {
      const offline = filterOffline(
        await speciesOffline.searchOfflineGroupSpecies(speciesGroup, q, includeSubtaxa, userLanguage, { speciesFile })
      );
      return { results: offline, source: 'offline_fallback', hasOfflineList: true, error: err };
    }
    return { results: [], source: 'non_bird_error', hasOfflineList: false, error: err };
  }
}

export async function fetchResults(term, state, dom, callbacks) {
  updateSubtaxaCheckboxState();
  const q = term.trim();
  state.voiceConfirmPending = false;
  if (dom?.input) {
    delete dom.input.dataset.voiceConfirmPending;
  }

  if (!q.length) {
    state.currentResults = [];
    state.activeIndex = -1;
    renderResults(state, dom);
    dom.emptyMsgEl.style.display = 'none';
    dom.emptyMsgEl.textContent = t('species.min_two_chars');
    return;
  }

  dom.emptyMsgEl.style.display = 'none';

  const includeSubtaxa = Boolean(document.getElementById('include-subtaxa')?.checked);
  const pageSpeciesGroup = String((callbacks.getSpeciesGroup && callbacks.getSpeciesGroup()) || '8');
  const activeGroups = typeof callbacks.getSpeciesGroups === 'function'
    ? callbacks.getSpeciesGroups()
    : getActiveSearchGroupIds(pageSpeciesGroup);
  const speciesGroup = (Array.isArray(activeGroups) && activeGroups.length === 1)
    ? String(activeGroups[0])
    : pageSpeciesGroup;
  const erFugl = (!Array.isArray(activeGroups) || activeGroups.length <= 1) && speciesGroup === '8';

  const res = await sokArter(q, {
    includeSubtaxa,
    speciesGroup,
    ...(Array.isArray(activeGroups) && activeGroups.length > 0 ? { speciesGroups: activeGroups } : {}),
    onAoStart: () => {
      callbacks.updateStatus('loading', t('species.searching_ao'));
    },
  });

  state.currentResults = res.results;
  state.activeIndex = state.currentResults.length ? 0 : -1;
  renderResults(state, dom);

  if (res.source === 'short') {
    dom.emptyMsgEl.style.display = 'block';
    dom.emptyMsgEl.textContent = t('species.type_more');
    callbacks.updateStatus('idle', t('species.ready'));
    return;
  }

  if (res.source === 'offline') {
    dom.emptyMsgEl.style.display = state.currentResults.length ? 'none' : 'block';
    callbacks.updateStatus('idle', t('species.ready'));
    return;
  }

  if (res.source === 'offline_empty') {
    dom.emptyMsgEl.style.display = 'block';
    const forceOffline = localStorage.getItem('forceOfflineSpecies') === '1';
    if (res.multiGroup) {
      dom.emptyMsgEl.textContent = t('species.no_offline_hits');
    } else if (erFugl && !forceOffline) {
      dom.emptyMsgEl.textContent = t('species.no_norgeslisten_hits');
    } else {
      dom.emptyMsgEl.textContent = (res.hasOfflineList ?? erFugl) ? t('species.no_offline_hits') : t('species.offline_birds_only');
    }
    callbacks.updateStatus('idle', t('species.ready'));
    return;
  }

  if (res.source === 'ao') {
    if (!state.currentResults.length) {
      dom.emptyMsgEl.style.display = 'block';
      dom.emptyMsgEl.textContent = t('species.no_ao_hits');
    }
    callbacks.updateStatus('idle', t('species.ready'));
    return;
  }

  if (res.source === 'non_bird_error') {
    dom.emptyMsgEl.style.display = 'block';
    dom.emptyMsgEl.textContent = t('species.non_bird_offline_err');
    callbacks.updateStatus('error', t('species.network_error'));
    return;
  }

  // offline_fallback
  const err = res.error;
  const serverNede = err instanceof TypeError;
  console.warn(
    serverNede
      ? 'Server utilgjengelig, bruker offline fallback:'
      : 'AO-søk feilet, prøver offline fallback:',
    err
  );

  const settingsLenke =
    `<a href="/settings.html" style="color:#3b82f6;text-decoration:underline;">⚙️ ${t('settings.title')}</a>`;
  let årsak;
  if (serverNede) {
    årsak = t('species.no_server_contact');
  } else if (!navigator.onLine) {
    årsak = t('species.you_are_offline');
  } else {
    årsak = t('species.ao_not_responding');
  }
  const statusHtml = `${årsak} — ${t('species.using_local_list')} — ${settingsLenke}`;
  callbacks.updateStatus('error', årsak, statusHtml);
  if (!state.currentResults.length) {
    dom.emptyMsgEl.style.display = 'block';
    dom.emptyMsgEl.textContent = t('species.no_local_hits');
  }
}

