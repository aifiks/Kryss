/**
 * Nyttårskryss-integrasjon (NX) for Kryss (`public/js/nyttaar.js`).
 *
 * Samlar:
 * 1. Fyrstegongs-popup i visingsperioden (30.12.2026–03.01.2027, konkurranse
 *    31.12.2026–02.01.2027 på nx.ifix.no) med val om å aktivera Nyttårskryss-modus
 *    (og setja mørkt tema som standard).
 * 2. Header-branding og live stillingspille (Midthordland vs. Resten) tilpassa
 *    Kryss-designsystemet, berre aktiv når Nyttårskryss-modus er på.
 * 3. Direkte opning av `/nx/` (proksiert `nx.ifix.no` på same opphav utan COOP/COEP)
 *    med eigen tilbakeknapp (`✕`) attende til Kryss, utan overflødig overleggsheader,
 *    slik at innebygde spel som `of.ifix.no` fungerer på både mobil og PC.
 * 4. Nøyaktige feiringsreglar frå EAO-NX (bombe / rakett / konfetti + artsvarsel)
 *    med angre-/slettehandtering for usende kladdar.
 * 5. Global polling av `latest_events` + push-lyttarar slik at nye funn i eigen region
 *    rullar over toppen av skjermen uansett kvar brukaren er i appen.
 */

import {
  NYTTAAR_COMPETITION_START,
  NYTTAAR_COMPETITION_END,
  NYTTAAR_WINDOW_START,
  NYTTAAR_WINDOW_END,
  NYTTAAR_REGION_KEY,
  NYTTAAR_REGION_ONBOARDED_KEY,
  VALID_REGIONS,
  isWithinNyttaarWindow,
  isNyttaarModeActive,
  shouldShowNyttaarPrompt,
  setNyttaarModeEnabled,
  getSelectedRegion,
  setSelectedRegion,
} from './nyttaar-mode.js';
import {
  triggerNyttaarEffect,
  showPushCelebrationTicker,
  dismissPushCelebrationTicker,
  hasCelebratedKey,
  markCelebratedKey,
  unmarkCelebratedKey,
  startHeaderFlame,
  stopHeaderFlame,
  startPillFlame,
  stopPillFlame,
} from './nyttaar-effects.js';
import {
  celebratePushedSpecies,
  consumePendingPushEvents,
  setupNyttaarPushListeners,
  getPushEventKey,
  updateNyttaarPushRegion,
} from './nyttaar-push.js';
import { t, getLanguage } from './i18n.js';
import { speciesDisplayName } from './storage.js';

export {
  NYTTAAR_COMPETITION_START,
  NYTTAAR_COMPETITION_END,
  NYTTAAR_WINDOW_START,
  NYTTAAR_WINDOW_END,
  VALID_REGIONS,
  isWithinNyttaarWindow,
  isNyttaarModeActive,
  shouldShowNyttaarPrompt,
  setNyttaarModeEnabled,
  getSelectedRegion,
  setSelectedRegion,
};

export const NYTTAAR_EXTERNAL_URL = 'https://nx.ifix.no';
export const NYTTAAR_INTEGRATED_URL = '/nx/';

const SEEN_POLL_EVENTS_SESSION_KEY = 'nyttaar_seen_poll_events_v1';

export function getNyttaarExternalUrl() {
  return NYTTAAR_INTEGRATED_URL;
}

// =========================================================================
// Direkte opning av /nx/ (nx.ifix.no på same opphav, utan overflødig header)
// =========================================================================

function buildCleanReturnUrl() {
  if (typeof window === 'undefined' || !window.location || !window.location.href) {
    return '/';
  }
  try {
    const u = new URL(window.location.href, window.location.origin || 'http://localhost');
    if (u.hash === '#nyttaar') u.hash = '';
    if (/^\/(nx(\/|$)|nyttaar|nyttars-x)/.test(u.pathname)) return '/';
    return u.href;
  } catch {
    return '/';
  }
}

export function getNyttaarPageUrl() {
  const returnUrl = buildCleanReturnUrl();
  if (returnUrl && returnUrl !== '/') {
    return `${NYTTAAR_INTEGRATED_URL}?return=${encodeURIComponent(returnUrl)}`;
  }
  return NYTTAAR_INTEGRATED_URL;
}

function syncRegionToNxStorage() {
  try {
    const saved = localStorage.getItem(NYTTAAR_REGION_KEY);
    if (saved && VALID_REGIONS.includes(saved)) {
      localStorage.setItem(NYTTAAR_REGION_ONBOARDED_KEY, '1');
    }
  } catch {
    // Ignorer
  }
}

export function isNyttaarOverlayOpen() {
  return false;
}

export function openNyttaarOverlay() {
  if (typeof window === 'undefined' || !window.location) return;
  syncRegionToNxStorage();

  if (typeof document !== 'undefined') {
    const headerMenu = document.getElementById('header-menu');
    if (headerMenu && headerMenu.open) {
      headerMenu.open = false;
    }
  }

  // Fjern eventuelt #nyttaar-anker før navigering så attende-knapp ikkje sender brukaren inn att i ei løkke
  try {
    if (window.location.hash === '#nyttaar' && window.history && typeof window.history.replaceState === 'function') {
      window.history.replaceState(null, '', buildCleanReturnUrl());
    }
  } catch {
    // Ignorer
  }

  const targetUrl = getNyttaarPageUrl();
  try {
    if (typeof window.location.assign === 'function') {
      window.location.assign(targetUrl);
      return;
    }
  } catch {
    // Fallback til location.href under
  }
  window.location.href = targetUrl;
}

export function closeNyttaarOverlay() {
  if (typeof document === 'undefined') return;
  const stale = document.getElementById('nyttaar-overlay');
  if (stale) stale.remove();
  if (document.body) {
    document.body.classList.remove('nyttaar-overlay-open');
  }
}

function attachOverlayTrigger(el) {
  if (!el || el.dataset.nyttaarOverlayBound === '1') return;
  el.dataset.nyttaarOverlayBound = '1';
  el.addEventListener('click', (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
      return;
    }
    event.preventDefault();
    openNyttaarOverlay();
  });
}

// =========================================================================
// Fyrstegongs-popup i visingsperioden (30.12.2026–03.01.2027)
// =========================================================================

export function showNyttaarActivationPrompt({ now = null, onResolved = null } = {}) {
  if (typeof document === 'undefined' || !document.body) return null;
  if (document.getElementById('nyttaar-prompt-backdrop')) return null;

  const backdrop = document.createElement('div');
  backdrop.id = 'nyttaar-prompt-backdrop';
  backdrop.className = 'nyttaar-prompt-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-labelledby', 'nyttaar-prompt-title');

  const currentRegion = getSelectedRegion();
  const regionOptions = VALID_REGIONS.map(
    (reg) => `<option value="${reg}"${reg === currentRegion ? ' selected' : ''}>${reg}</option>`,
  ).join('');

  backdrop.innerHTML = `
    <div class="nyttaar-prompt-card">
      <div class="nyttaar-prompt-badge" aria-hidden="true">🎇 31.12.2026 – 02.01.2027 · nx.ifix.no</div>
      <h2 id="nyttaar-prompt-title" class="nyttaar-prompt-title">${t('nyttaar.prompt.title')}</h2>
      <p class="nyttaar-prompt-body">${t('nyttaar.prompt.body')}</p>
      <div class="nyttaar-prompt-region">
        <label for="nyttaar-prompt-region-select">${t('nyttaar.settings.region_label')}</label>
        <select id="nyttaar-prompt-region-select">${regionOptions}</select>
      </div>
      <p class="nyttaar-prompt-hint">${t('nyttaar.prompt.dark_hint')}</p>
      <div class="nyttaar-prompt-actions">
        <button type="button" id="nyttaar-prompt-decline" class="nyttaar-prompt-btn is-secondary">${t('nyttaar.prompt.decline')}</button>
        <button type="button" id="nyttaar-prompt-accept" class="nyttaar-prompt-btn is-primary">${t('nyttaar.prompt.accept')}</button>
      </div>
    </div>
  `;

  const closePrompt = () => {
    backdrop.remove();
  };

  backdrop.querySelector('#nyttaar-prompt-accept')?.addEventListener('click', () => {
    const sel = backdrop.querySelector('#nyttaar-prompt-region-select');
    if (sel && sel.value) {
      setSelectedRegion(sel.value);
    }
    setNyttaarModeEnabled(true, { source: 'prompt', applyDarkTheme: true, now });
    closePrompt();
    activateNyttaarRuntime(now);
    if (typeof onResolved === 'function') onResolved(true);
  });

  backdrop.querySelector('#nyttaar-prompt-decline')?.addEventListener('click', () => {
    setNyttaarModeEnabled(false, { source: 'prompt', applyDarkTheme: false, now });
    closePrompt();
    if (typeof onResolved === 'function') onResolved(false);
  });

  document.body.appendChild(backdrop);
  return backdrop;
}

// =========================================================================
// Konkurransestatus, 175-liste og nøyaktige feiringsreglar (frå EAO-NX)
// =========================================================================

let statusData = null;
let pollTimer = null;
let official175Set = new Set();
let officialNameSet = new Set();
let officialSciSet = new Set();
let subspeciesMap = new Map();
const ONBOARDING_STORAGE_KEY = 'kryss_onboarding_done';
const TOUR_CLOSED_EVENT = 'kryss:tour-closed';

let isInitialized = false;
let runtimeStarted = false;
let waitingForTourClose = false;
let hasInitializedPollEvents = false;
const seenPollEventKeys = new Set();

function hasCompletedOnboardingTour() {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(ONBOARDING_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function isTourCurrentlyOpen() {
  return Boolean(typeof document !== 'undefined' && document.body && document.body.dataset.kryssTour === '1');
}

function onTourClosedForPrompt(ev) {
  if (ev?.detail?.fromFinishNavigation) return;
  if (!hasCompletedOnboardingTour()) return;
  if (isNyttaarModeActive() || !shouldShowNyttaarPrompt()) return;
  const isReportPage = typeof document !== 'undefined' && document.body && document.body.classList.contains('page-report');
  if (!isReportPage) return;
  showNyttaarActivationPrompt();
}

function bindPromptAfterTourListener() {
  if (waitingForTourClose || typeof document === 'undefined') return;
  waitingForTourClose = true;
  document.addEventListener(TOUR_CLOSED_EVENT, onTourClosedForPrompt);
}

function unbindPromptAfterTourListener() {
  if (!waitingForTourClose || typeof document === 'undefined') return;
  waitingForTourClose = false;
  document.removeEventListener(TOUR_CLOSED_EVENT, onTourClosedForPrompt);
}

const officialAoSpeciesHordaland = new Set();
const officialAoSpeciesByRegion = new Map();

function loadSeenPollEventsFromSession() {
  try {
    if (typeof sessionStorage === 'undefined') return;
    const raw = sessionStorage.getItem(SEEN_POLL_EVENTS_SESSION_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      for (const k of parsed) {
        if (typeof k === 'string' && k) seenPollEventKeys.add(k);
      }
      hasInitializedPollEvents = true;
    }
  } catch {
    // Ignorer
  }
}

function saveSeenPollEventsToSession() {
  try {
    if (typeof sessionStorage === 'undefined') return;
    const arr = Array.from(seenPollEventKeys).slice(-400);
    sessionStorage.setItem(SEEN_POLL_EVENTS_SESSION_KEY, JSON.stringify(arr));
  } catch {
    // Ignorer
  }
}

function recordOfficialAoStatus(data) {
  if (!data) return;
  officialAoSpeciesHordaland.clear();
  officialAoSpeciesByRegion.clear();
  for (const s of (data.species_list_hordaland || [])) {
    const tid = Number(s.taxonId || s.id);
    const name = String(s.norwegianName || s.norwegian || s.name || '').trim().toLowerCase();
    if (tid) officialAoSpeciesHordaland.add(tid);
    if (name) officialAoSpeciesHordaland.add(name);
  }
  for (const [reg, regObj] of Object.entries(data.regions_data || {})) {
    const regSet = new Set();
    for (const s of ((regObj && regObj.species_list) || [])) {
      const tid = Number(s.taxonId || s.id);
      const name = String(s.norwegianName || s.norwegian || s.name || '').trim().toLowerCase();
      if (tid) regSet.add(tid);
      if (name) regSet.add(name);
    }
    officialAoSpeciesByRegion.set(reg, regSet);
  }
}

export function isUserTyping() {
  if (typeof document === 'undefined') return false;
  if (document.body && document.body.classList.contains('felt-kb-open')) return true;
  const activeEl = document.activeElement;
  if (!activeEl) return false;
  const tag = activeEl.tagName.toLowerCase();
  const isInput = tag === 'input' || tag === 'textarea' || tag === 'select';
  return Boolean(isInput || activeEl.isContentEditable);
}

export function isIndeterminateSpecies(species) {
  if (!species) return false;
  const name = String(species.norwegian || species.norwegianName || species.name || species.taxonName || '').trim().toLowerCase();
  const sci = String(species.latin || species.scientificName || species.latinName || '').trim().toLowerCase();
  if (name.startsWith('ub.') || name.startsWith('ub ') || name.startsWith('ub-') || /\bub(?:\.|\b)/i.test(name) || name.includes(' ubest')) {
    return true;
  }
  if (sci.endsWith(' sp.') || sci.endsWith(' spec.') || sci.includes(' sp. ') || sci.includes(' spec. ') || sci.includes(' indet')) {
    return true;
  }
  return false;
}

async function load175SpeciesData() {
  if (official175Set.size > 0) return;
  try {
    const res = await fetch('/data/nyttaar_arter_180.json');
    if (res.ok) {
      const data = await res.json();
      official175Set.clear();
      officialNameSet.clear();
      officialSciSet.clear();
      subspeciesMap.clear();
      for (const sp of data) {
        const tid = Number(sp.taxonId);
        official175Set.add(tid);
        if (sp.norwegianName) officialNameSet.add(sp.norwegianName.trim().toLowerCase());
        if (sp.scientificName) officialSciSet.add(sp.scientificName.trim().toLowerCase());
        for (const subId of (sp.subspeciesTaxonIds || [])) {
          subspeciesMap.set(Number(subId), tid);
        }
      }
    }
  } catch {
    // Fallback ved nettverksfeil
  }
}

async function fetchStatus() {
  try {
    let res = await fetch('/api/nyttars-x/status');
    if (!res.ok) {
      res = await fetch('/api/nyttaar-status');
    }
    if (!res.ok) return null;
    const data = await res.json();
    if (data) {
      recordOfficialAoStatus(data);
    }
    return data;
  } catch {
    return null;
  }
}

export function setStatusDataForTests(data) {
  statusData = data;
  recordOfficialAoStatus(data);
}

export function getCurrentStatusData() {
  return statusData;
}

/**
 * Handterer nye hendingar frå `statusData.latest_events` for brukaren sin region,
 * på same måte som nx.ifix.no gjer i nettlesaren / som PWA.
 */
export function processPolledLatestEvents(data) {
  if (!isNyttaarModeActive() || !data || !Array.isArray(data.latest_events)) return [];
  const events = data.latest_events;
  if (!hasInitializedPollEvents) {
    loadSeenPollEventsFromSession();
  }
  if (!hasInitializedPollEvents) {
    for (const ev of events) {
      const key = getPushEventKey(ev);
      if (key) seenPollEventKeys.add(key);
    }
    hasInitializedPollEvents = true;
    saveSeenPollEventsToSession();
    return [];
  }

  const freshEvents = [];
  for (const ev of events) {
    const key = getPushEventKey(ev);
    if (key && !seenPollEventKeys.has(key)) {
      seenPollEventKeys.add(key);
      freshEvents.push(ev);
    }
  }
  if (freshEvents.length === 0) return [];
  saveSeenPollEventsToSession();

  const userRegion = getSelectedRegion();
  const myRegionFresh = freshEvents.filter((ev) => ev && ev.region === userRegion);
  if (myRegionFresh.length > 0) {
    return celebratePushedSpecies(myRegionFresh, {
      selectedRegion: userRegion,
      blurKeyboard: false,
    });
  }
  return [];
}

export function resetPollEventsForTests() {
  seenPollEventKeys.clear();
  hasInitializedPollEvents = false;
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(SEEN_POLL_EVENTS_SESSION_KEY);
    }
  } catch {
    // Ignorer
  }
}

/**
 * Oppdaterer Nyttårskryss-headeren i Kryss.
 * Når Nyttårskryss-modus er AV, fjernar denne funksjonen all NX-styling så
 * Kryss ser ut og oppfører seg nøyaktig som vanleg.
 */
export function updateNyttaarUI(data, now = null) {
  const modeActive = isNyttaarModeActive(now);
  const appHeader = document.querySelector('.app-header');
  const headerPill = document.getElementById('nyttaar-header-pill');
  const menuLink = document.getElementById('nyttaar-menu-link');

  if (typeof document !== 'undefined' && document.body) {
    document.body.classList.toggle('nyttaar-mode-active', modeActive);
  }

  if (!modeActive) {
    if (appHeader) appHeader.classList.remove('nyttaar-header-active');
    if (headerPill) headerPill.style.display = 'none';
    if (menuLink) menuLink.hidden = true;
    stopHeaderFlame();
    stopPillFlame();
    dismissPushCelebrationTicker();
    const alertBox = document.getElementById('nyttaar-species-alert');
    if (alertBox) alertBox.style.display = 'none';
    syncRaritySuppressionByNyttaar(false);
    return;
  }

  if (appHeader) {
    appHeader.classList.add('nyttaar-header-active');
  }
  startHeaderFlame(appHeader);

  const integratedUrl = getNyttaarPageUrl();

  if (menuLink) {
    menuLink.hidden = false;
    menuLink.setAttribute('href', integratedUrl);
    attachOverlayTrigger(menuLink);
  }

  if (headerPill) {
    headerPill.style.display = 'inline-flex';
    headerPill.setAttribute('href', integratedUrl);
    attachOverlayTrigger(headerPill);
    startPillFlame();

    const fullEl = headerPill.querySelector('.nyttaar-pill-full');
    const shortEl = headerPill.querySelector('.nyttaar-pill-short');
    const miniEl = headerPill.querySelector('.nyttaar-pill-mini');

    if (data && data.duel) {
      const m = Number(data.duel.midthordland) || 0;
      const r = Number(data.duel.resten) || 0;
      if (fullEl) fullEl.innerHTML = `Midthordland: <span class="nyttaar-pill-num">${m}</span> – Resten: <span class="nyttaar-pill-num">${r}</span>`;
      if (shortEl) shortEl.innerHTML = `M: <span class="nyttaar-pill-num">${m}</span> – R: <span class="nyttaar-pill-num">${r}</span>`;
      if (miniEl) miniEl.innerHTML = `<span class="nyttaar-pill-num">${m}–${r}</span>`;
      if (!fullEl && !shortEl && !miniEl) {
        headerPill.textContent = `M: ${m} – R: ${r}`;
      }
      let diffTekst = t('nyttaar.duel.tied');
      if (data.duel.diff > 0) diffTekst = t('nyttaar.duel.banner_midthordland_leads', { diff: data.duel.diff });
      else if (data.duel.diff < 0) diffTekst = t('nyttaar.duel.banner_resten_leads', { diff: Math.abs(data.duel.diff) });
      headerPill.title = `Midthordland: ${m} · Resten: ${r} (${diffTekst})`;
    } else {
      if (fullEl) fullEl.textContent = 'Nyttårs-X';
      if (shortEl) shortEl.textContent = 'Nyttårs-X';
      if (miniEl) miniEl.textContent = 'NX';
      if (!fullEl && !shortEl && !miniEl) headerPill.textContent = 'Nyttårs-X';
      headerPill.title = t('nyttaar.logo_title_active');
    }
  }

  if (!(data && data.active)) {
    const alertBox = document.getElementById('nyttaar-species-alert');
    if (alertBox) alertBox.style.display = 'none';
    syncRaritySuppressionByNyttaar(false);
  }
}

async function pollCycle() {
  if (!isNyttaarModeActive()) {
    deactivateNyttaarRuntime();
    return;
  }
  if (typeof document !== 'undefined' && document.hidden) return;
  const data = await fetchStatus();
  if (data) {
    statusData = data;
    updateNyttaarUI(data);
    processPolledLatestEvents(data);
  }
  scheduleNextPoll();
}

function scheduleNextPoll() {
  if (pollTimer) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
  if (!isNyttaarModeActive()) return;
  if (typeof document !== 'undefined' && !document.hidden) {
    pollTimer = setTimeout(pollCycle, 60000);
  }
}

function handleVisibilityChange() {
  if (typeof document !== 'undefined' && document.hidden) {
    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
  } else if (isNyttaarModeActive()) {
    pollCycle();
  } else {
    deactivateNyttaarRuntime();
  }
}

function ensureSpeciesAlertBox() {
  if (typeof document === 'undefined') return null;
  let box = document.getElementById('nyttaar-species-alert');
  if (box) return box;

  const rarityBox = document.getElementById('rarity-warning');
  if (!rarityBox || !rarityBox.parentNode) return null;

  box = document.createElement('div');
  box.id = 'nyttaar-species-alert';
  box.className = 'nyttaar-species-alert';
  box.setAttribute('role', 'status');
  box.setAttribute('aria-live', 'polite');
  box.style.display = 'none';
  box.innerHTML = `
    <span class="nyttaar-alert-icon" id="nyttaar-species-alert-icon">💣</span>
    <div class="nyttaar-alert-text">
      <strong id="nyttaar-species-alert-title">${t('nyttaar.alert.bomb.title')}</strong>
      <div id="nyttaar-species-alert-body">${t('nyttaar.alert.default_body')}</div>
    </div>
  `;

  rarityBox.parentNode.insertBefore(box, rarityBox.nextSibling);
  return box;
}

function syncRaritySuppressionByNyttaar(forceActive = null) {
  if (typeof document === 'undefined') return;
  const rarityBox = document.getElementById('rarity-warning');
  if (!rarityBox || !rarityBox.classList) return;
  const alertBox = document.getElementById('nyttaar-species-alert');
  const alertVisible = Boolean(
    alertBox
    && !alertBox.hidden
    && alertBox.style.display !== 'none'
  );
  const nyttaarOn = forceActive !== null ? Boolean(forceActive) : isNyttaarModeActive();
  const shouldSuppress = nyttaarOn && alertVisible && rarityBox.style.display !== 'none';
  if (rarityBox.classList.contains('is-suppressed-by-nyttaar') !== shouldSuppress) {
    rarityBox.classList.toggle('is-suppressed-by-nyttaar', shouldSuppress);
    if (shouldSuppress) rarityBox.setAttribute('aria-hidden', 'true');
    else rarityBox.removeAttribute('aria-hidden');
  }
}

const KOMMUNE_TO_REGION = {
  alver: 'Nordhordland',
  austrheim: 'Nordhordland',
  fedje: 'Nordhordland',
  masfjorden: 'Nordhordland',
  modalen: 'Nordhordland',
  askøy: 'Midthordland',
  askoy: 'Midthordland',
  austevoll: 'Midthordland',
  bergen: 'Midthordland',
  bjørnafjorden: 'Midthordland',
  bjornafjorden: 'Midthordland',
  osterøy: 'Midthordland',
  osteroy: 'Midthordland',
  vaksdal: 'Midthordland',
  eidfjord: 'Indre Hordaland',
  granvin: 'Indre Hordaland',
  kvam: 'Indre Hordaland',
  odda: 'Indre Hordaland',
  ullensvang: 'Indre Hordaland',
  ulvik: 'Indre Hordaland',
  voss: 'Indre Hordaland',
  bømlo: 'Sunnhordland',
  bomlo: 'Sunnhordland',
  etne: 'Sunnhordland',
  fitjar: 'Sunnhordland',
  kvinnherad: 'Sunnhordland',
  stord: 'Sunnhordland',
  sveio: 'Sunnhordland',
  tysnes: 'Sunnhordland',
};

export function getRegionForMunicipality(municipalityName) {
  if (!municipalityName) return null;
  const norm = String(municipalityName).trim().toLowerCase().replace(/\s*kommune$/i, '');
  return KOMMUNE_TO_REGION[norm] || null;
}

function isBirdSpecies(species, obs = null) {
  const gid = obs?.speciesGroupId ?? species?.speciesGroupId;
  if (gid != null && String(gid).trim() !== '' && String(gid).trim() !== '8') {
    return false;
  }
  return true;
}

/**
 * Reknar ut feiringstype ('bombe' | 'rakett' | 'konfetti' | null) etter dei eksakte reglane i EAO-NX.
 * AO trumfar 175-lista: sanntids AO-observasjonar i pågåande sesong overstyrer historiske lister.
 */
export function evaluateSpeciesEventType(selectedSpecies, userRegion) {
  if (!isNyttaarModeActive() || !statusData || !statusData.active || !selectedSpecies) return null;
  if (!isBirdSpecies(selectedSpecies)) return null;
  if (isIndeterminateSpecies(selectedSpecies)) return null;

  const rawTaxonId = selectedSpecies.taxonId || selectedSpecies.id;
  const spNor = String(selectedSpecies.norwegian || selectedSpecies.norwegianName || selectedSpecies.name || selectedSpecies.taxonName || selectedSpecies.nameNob || '');
  const spNno = String(selectedSpecies.nynorsk || selectedSpecies.nynorskName || selectedSpecies.nameNno || '');
  const spSci = String(selectedSpecies.latin || selectedSpecies.scientificName || selectedSpecies.latinName || '');
  const normNor = spNor.trim().toLowerCase();
  const normNno = spNno.trim().toLowerCase();
  const normSci = spSci.trim().toLowerCase();

  const numId = rawTaxonId ? Number(rawTaxonId) : null;
  const resolvedId = numId ? (subspeciesMap.get(numId) || numId) : null;

  function matchesSpecies(s) {
    if (!s) return false;
    const sId = Number(s.taxonId || s.id);
    const sResolved = subspeciesMap.get(sId) || sId;
    if (resolvedId && sResolved === resolvedId) return true;
    if (numId && sId === numId) return true;
    if (resolvedId && sId === resolvedId) return true;

    const sNor = String(s.norwegianName || s.norwegian || s.name || '').trim().toLowerCase();
    const sNno = String(s.nynorskName || s.nynorsk_name || '').trim().toLowerCase();
    const sSci = String(s.scientificName || s.latin || '').trim().toLowerCase();

    if (normNor && sNor) {
      if (normNor === sNor) return true;
      const clean1 = normNor.split('(')[0].split(',')[0].trim();
      const clean2 = sNor.split('(')[0].split(',')[0].trim();
      if (clean1 && clean2 && clean1 === clean2) return true;
    }
    if (normNno && (sNno || sNor)) {
      if (sNno && normNno === sNno) return true;
      if (normNno === sNor) return true;
    }
    if (normNor && sNno && normNor === sNno) return true;
    if (normSci && sSci && normSci === sSci) return true;
    return false;
  }

  const reg = userRegion || getSelectedRegion();
  const regData = statusData.regions_data && statusData.regions_data[reg];
  const regList = (regData && regData.species_list) || [];
  if (regList.some(matchesSpecies)) {
    return null;
  }

  const hordalandList = statusData.species_list_hordaland || [];
  if (hordalandList.some(matchesSpecies)) {
    return 'konfetti';
  }

  const in175 = (typeof window !== 'undefined' && window.nyttaar && typeof window.nyttaar.isSpeciesIn175 === 'function')
    ? window.nyttaar.isSpeciesIn175(resolvedId, spNor || spNno || spSci)
    : (resolvedId ? official175Set.has(resolvedId) : false);

  if (!in175) {
    return 'bombe';
  }

  return 'rakett';
}

export function updateSpeciesAlert(selectedSpecies) {
  const alertBox = ensureSpeciesAlertBox();
  if (!alertBox) {
    syncRaritySuppressionByNyttaar(false);
    return;
  }
  if (!isNyttaarModeActive() || !statusData || !statusData.active || !selectedSpecies || !isBirdSpecies(selectedSpecies)) {
    alertBox.style.display = 'none';
    syncRaritySuppressionByNyttaar(false);
    return;
  }

  if (isIndeterminateSpecies(selectedSpecies)) {
    alertBox.style.display = 'none';
    syncRaritySuppressionByNyttaar(false);
    return;
  }

  const userRegion = getSelectedRegion();
  const evType = evaluateSpeciesEventType(selectedSpecies, userRegion);
  if (!evType) {
    alertBox.style.display = 'none';
    syncRaritySuppressionByNyttaar(false);
    return;
  }

  const iconEl = document.getElementById('nyttaar-species-alert-icon');
  const titleEl = document.getElementById('nyttaar-species-alert-title');
  const bodyEl = document.getElementById('nyttaar-species-alert-body');

  if (evType === 'bombe') {
    if (iconEl) iconEl.textContent = '💣';
    if (titleEl) titleEl.textContent = t('nyttaar.alert.bomb.title');
    if (bodyEl) bodyEl.textContent = t('nyttaar.alert.bomb.body');
  } else if (evType === 'rakett') {
    if (iconEl) iconEl.textContent = '🚀';
    if (titleEl) titleEl.textContent = t('nyttaar.alert.rocket.title');
    if (bodyEl) bodyEl.textContent = t('nyttaar.alert.rocket.body');
  } else {
    if (iconEl) iconEl.textContent = '🎉';
    if (titleEl) titleEl.textContent = t('nyttaar.alert.confetti.title', { region: userRegion });
    if (bodyEl) bodyEl.textContent = t('nyttaar.alert.confetti.body');
  }
  alertBox.style.display = 'flex';
  syncRaritySuppressionByNyttaar(true);
}

export function onObservationCommitted(obs, state) {
  if (!isNyttaarModeActive()) return false;
  if (!statusData || !statusData.active) return false;
  if (!obs || !obs.species) return false;
  if (!isBirdSpecies(obs.species, obs)) return false;
  if (isIndeterminateSpecies(obs.species)) return false;
  if (obs.notSpontaneous || obs.notRefound || obs.notFound) return false;

  try {
    const userRegion = getSelectedRegion();
    const kommune = (state && state.currentPlaceKommune) || obs.placeName || obs.kommune || '';
    const detectedRegion = getRegionForMunicipality(kommune);
    const obsRegion = detectedRegion || userRegion;

    const evType = evaluateSpeciesEventType(obs.species, obsRegion);
    if (!evType) return false;

    const rawTaxonId = obs.species.taxonId || obs.species.id;
    const numId = rawTaxonId ? Number(rawTaxonId) : null;
    const resolvedId = numId ? (subspeciesMap.get(numId) || numId) : null;
    const spNor = String(obs.species.norwegian || obs.species.norwegianName || obs.species.name || obs.species.taxonName || obs.species.nameNob || '').trim();
    const spNno = String(obs.species.nameNno || obs.species.nynorsk || obs.species.nynorskName || '').trim();
    const spEng = String(obs.species.nameEng || '').trim();
    const spSci = String(obs.species.latin || obs.species.scientificName || obs.species.latinName || '').trim();

    const key = `${obsRegion}:${resolvedId || rawTaxonId || spNor.toLowerCase()}`;
    if (hasCelebratedKey(key)) return false;

    markCelebratedKey(key);

    if (statusData) {
      if (!statusData.species_list_hordaland) statusData.species_list_hordaland = [];
      statusData.species_list_hordaland.push({
        taxonId: resolvedId || rawTaxonId,
        norwegianName: spNor,
        nynorskName: spNno,
        scientificName: spSci,
      });

      if (!statusData.regions_data) statusData.regions_data = {};
      if (!statusData.regions_data[obsRegion]) {
        statusData.regions_data[obsRegion] = { species_list: [] };
      }
      if (!statusData.regions_data[obsRegion].species_list) {
        statusData.regions_data[obsRegion].species_list = [];
      }
      statusData.regions_data[obsRegion].species_list.push({
        taxonId: resolvedId || rawTaxonId,
        norwegianName: spNor,
        nynorskName: spNno,
        scientificName: spSci,
      });
    }

    triggerNyttaarEffect(evType, {
      blurKeyboard: false,
      speciesName: speciesDisplayName(obs.species) || spNor,
    });

    showPushCelebrationTicker([{
      species_id: resolvedId || rawTaxonId,
      species_name: spNor,
      nynorsk_name: spNno,
      nameEng: spEng || undefined,
      scientific_name: spSci,
      region: obsRegion,
      municipality: kommune,
      type: evType,
    }], obsRegion);
    return true;
  } catch {
    // Feiring skal aldri hindra registrering
    return false;
  }
}

export async function onObservationDeleted(obs) {
  if (!isNyttaarModeActive() || !statusData || !statusData.active || !obs) return;
  if (obs.sentTs) return;

  try {
    const userRegion = getSelectedRegion();
    const kommune = obs.placeName || obs.kommune || '';
    const detectedRegion = getRegionForMunicipality(kommune);
    const obsRegion = detectedRegion || userRegion;

    const rawTaxonId = obs.species && (obs.species.taxonId || obs.species.id);
    const numId = rawTaxonId ? Number(rawTaxonId) : null;
    const resolvedId = numId ? (subspeciesMap.get(numId) || numId) : null;
    const spNor = String((obs.species && (obs.species.norwegian || obs.species.norwegianName || obs.species.name || obs.species.taxonName)) || '').trim();
    const normNor = spNor.toLowerCase();

    const regSet = officialAoSpeciesByRegion.get(obsRegion);
    const inAoRegion = Boolean(
      regSet && (
        (resolvedId && regSet.has(resolvedId))
        || (rawTaxonId && regSet.has(Number(rawTaxonId)))
        || (normNor && regSet.has(normNor))
      ),
    );
    const inAoHordaland = Boolean(
      (resolvedId && officialAoSpeciesHordaland.has(resolvedId))
      || (rawTaxonId && officialAoSpeciesHordaland.has(Number(rawTaxonId)))
      || (normNor && officialAoSpeciesHordaland.has(normNor)),
    );

    if (!inAoRegion) {
      const key = `${obsRegion}:${resolvedId || rawTaxonId || normNor}`;
      unmarkCelebratedKey(key);

      if (statusData && statusData.regions_data && statusData.regions_data[obsRegion]) {
        const regList = statusData.regions_data[obsRegion].species_list || [];
        statusData.regions_data[obsRegion].species_list = regList.filter((s) => {
          const sId = Number(s.taxonId || s.id);
          const sResolved = subspeciesMap.get(sId) || sId;
          const sName = String(s.norwegianName || s.norwegian || s.name || '').trim().toLowerCase();
          if (resolvedId && sResolved === resolvedId) return false;
          if (rawTaxonId && sId === Number(rawTaxonId)) return false;
          if (normNor && sName === normNor) return false;
          return true;
        });
      }
    }

    if (!inAoHordaland) {
      if (statusData && statusData.species_list_hordaland) {
        statusData.species_list_hordaland = statusData.species_list_hordaland.filter((s) => {
          const sId = Number(s.taxonId || s.id);
          const sResolved = subspeciesMap.get(sId) || sId;
          const sName = String(s.norwegianName || s.norwegian || s.name || '').trim().toLowerCase();
          if (resolvedId && sResolved === resolvedId) return false;
          if (rawTaxonId && sId === Number(rawTaxonId)) return false;
          if (normNor && sName === normNor) return false;
          return true;
        });
      }
    }
  } catch {
    // Ignorer
  }
}

export async function onObservationsCleared(unexportedList) {
  if (!isNyttaarModeActive() || !Array.isArray(unexportedList)) return;
  for (const obs of unexportedList) {
    if (obs && !obs.sentTs) {
      await onObservationDeleted(obs);
    }
  }
}

// =========================================================================
// Livssyklus og global oppstart på tvers av alle sider i Kryss
// =========================================================================

async function activateNyttaarRuntime(now = null) {
  if (!isNyttaarModeActive(now)) {
    updateNyttaarUI(null, now);
    return;
  }

  syncRegionToNxStorage();
  updateNyttaarUI(statusData, now);
  setupNyttaarPushListeners({ isTypingFn: isUserTyping });

  if (typeof window !== 'undefined' && window.location && window.location.hash === '#nyttaar') {
    openNyttaarOverlay();
  }

  if (!runtimeStarted) {
    runtimeStarted = true;
    document.addEventListener('visibilitychange', handleVisibilityChange);
    document.addEventListener('species:selected', (ev) => {
      updateSpeciesAlert(ev?.detail?.species || null);
    });
    document.addEventListener('kryss:nyttaar-region-changed', (ev) => {
      if (ev?.detail?.region) {
        updateNyttaarPushRegion(ev.detail.region).catch(() => {});
      }
    });
  }

  await consumePendingPushEvents(getSelectedRegion(), { blurKeyboard: false }).catch(() => {});

  const initialStatus = await fetchStatus();
  if (initialStatus) {
    statusData = initialStatus;
    updateNyttaarUI(initialStatus);
    processPolledLatestEvents(initialStatus);
  }

  if (statusData && statusData.active) {
    await load175SpeciesData();
  }
  scheduleNextPoll();
}

function deactivateNyttaarRuntime() {
  if (pollTimer) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
  closeNyttaarOverlay({ fromPopstate: true });
  updateNyttaarUI(null);
}

/**
 * Initialiserer Nyttårskryss-modus.
 * - Utanom 30.12.2026–03.01.2027: gjer ingenting (0 nettverkskall, full dvale).
 * - Innanfor 30.12.2026–03.01.2027 fyrste gongen på rapporteringssida: viser aktiverings-popup.
 * - Når Nyttårskryss-modus er aktiv: koplar header, overlegg, feiring, polling og global ticker.
 */
export async function initNyttaar() {
  if (isInitialized) return;
  isInitialized = true;

  if (typeof document !== 'undefined') {
    document.addEventListener('kryss:nyttaar-mode-changed', (ev) => {
      if (ev?.detail?.active) {
        activateNyttaarRuntime();
      } else {
        deactivateNyttaarRuntime();
      }
    });
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('storage', (ev) => {
      if (!ev || ev.key === 'nyttaar_mode_v1' || ev.key === 'nyttaar_test_date_v1') {
        if (isNyttaarModeActive()) {
          activateNyttaarRuntime();
        } else {
          deactivateNyttaarRuntime();
        }
      }
    });
  }

  if (isNyttaarModeActive()) {
    await activateNyttaarRuntime();
    return;
  }

  // Vis fyrstegongs-popup på hovudsida når datoen er i 30.12.2026–03.01.2027,
  // men vent til etter omvisinga dersom brukaren opnar appen for fyrste gong.
  const isReportPage = typeof document !== 'undefined' && document.body && document.body.classList.contains('page-report');
  if (isReportPage && shouldShowNyttaarPrompt()) {
    if (hasCompletedOnboardingTour() && !isTourCurrentlyOpen()) {
      showNyttaarActivationPrompt();
    } else {
      bindPromptAfterTourListener();
    }
  }
}

export function resetNyttaarInitForTests() {
  isInitialized = false;
  runtimeStarted = false;
  unbindPromptAfterTourListener();
  if (pollTimer) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
  statusData = null;
  official175Set.clear();
  officialNameSet.clear();
  officialSciSet.clear();
  subspeciesMap.clear();
  resetPollEventsForTests();
}

// Eksponert globalt grensesnitt på window.nyttaar
if (typeof window !== 'undefined') {
  window.nyttaar = {
    isModeActive: () => isNyttaarModeActive(),
    isActive: () => Boolean(isNyttaarModeActive() && statusData && statusData.active),
    openDashboard: () => openNyttaarOverlay(),
    closeDashboard: () => closeNyttaarOverlay(),
    getSelectedRegion: () => getSelectedRegion(),
    setSelectedRegion: (r) => setSelectedRegion(r),
    isSpeciesIn175: (taxonId, speciesName) => {
      if (taxonId) {
        const numId = Number(taxonId);
        if (official175Set.has(numId)) return true;
        const parentId = subspeciesMap.get(numId);
        if (parentId && official175Set.has(parentId)) return true;
      }
      if (speciesName) {
        const norm = String(speciesName).trim().toLowerCase();
        if (officialNameSet.has(norm) || officialSciSet.has(norm)) return true;
      }
      return false;
    },
    isSpeciesIn180: (taxonId, speciesName) => window.nyttaar.isSpeciesIn175(taxonId, speciesName),
    isIndeterminateSpecies: (species) => isIndeterminateSpecies(species),
    updateSpeciesAlert: (species) => updateSpeciesAlert(species),
    evaluateSpeciesEventType: (species, region) => evaluateSpeciesEventType(species, region),
    onObservationCommitted: (obs, state) => onObservationCommitted(obs, state),
    onObservationDeleted: async (obs) => onObservationDeleted(obs),
    onObservationsCleared: async (unexportedList) => onObservationsCleared(unexportedList),
    triggerEffect: (type, opts) => triggerNyttaarEffect(type, opts),
    showPushTicker: (events, region) => showPushCelebrationTicker(events, region || getSelectedRegion()),
    dismissPushTicker: () => dismissPushCelebrationTicker(),
    getStatusData: () => statusData,
  };
}
