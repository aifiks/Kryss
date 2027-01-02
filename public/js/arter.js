/**
 * Generisk registreringsside for alle artsgrupper unntatt fugl (speciesGroupId != '8').
 *
 * Skiller ikke-fugl-flyten (kun egne private lokaliteter + datadrevet skjema fra
 * public/data/artsgrupper/gruppe_<id>.json) rent fra fuglesiden (index.html/main.js),
 * samtidig som ③ Lista di (fugleobservasjoner_v1) og ④ Send inn deles 100 % slik at
 * brukeren alltid ser hele sin samlede observasjonsliste på samme side.
 */

import {
  logPageView,
  ensureAoPrivateSites,
  getCachedPrivateSites,
  getCachedBboxSites,
  fetchAoSitesCached,
  loadSpeciesGroupsIndex,
  loadSpeciesGroupLists,
  preloadSpeciesGroupLists,
  hasActiveAoLogin,
} from './api.js';
import {
  loadObservations,
  saveObservations,
  loadAoDirectAutoClear,
  saveAoDirectAutoClear,
  saveLastKnownPosition,
  loadLastKnownPosition,
  clearLastKnownPosition,
  saveCurrentPlace,
  loadCurrentPlace,
  clearCurrentPlace,
  isPrivatePlace,
  resolveCurrentPlaceForSpeciesGroup,
  lesArbeidslisteForOverforing,
  loadAllowUnknownCount,
  leggTilMedobservatorer,
  isNynorsk,
  speciesDisplayName,
} from './storage.js';
import {
  setStatus,
  setLocationStatus,
  showToast,
  showOfflineNotAvailableDialog,
  showNoticeDialog,
  showChoiceDialog,
  initAndroidExitConfirm,
  MODE_SPLASH_DURATION_MS,
} from './ui.js';
import { t, applyTranslations } from './i18n.js';
import { berikArterMedNynorsk } from './species_offline.js';
import {
  DEFAULT_MAP_CENTER,
  setAoSiteSuggestions,
  openMapPage,
  updateCreateSiteBtnVisibility,
  initCreateSite,
  velgNaermesteLokalitet,
} from './location.js';
import { renderObservations } from './observations.js';
import { samleFunnPerLokalitet, samleKjenteLokaliteterForFunnKart, byggReturTilListeUrl } from './funn-kart.js';
import { getVisitTimeSpan, isVisitLocked, visitExists, findOpenVisitId } from './visits.js';
import { apneGruppeRedigering, lagreVentendeKartvalg, hentOgFjernVentendeKartvalg } from './gruppe-redigering.js';
import { initFlyttFunn } from './flytt-funn.js';
import { openEditModal, hentOgFjernVentendeEditKartvalg } from './edit-modal.js';
import {
  updateSectionStates,
  pulseSearchFieldAndFocus,
  bindLockedSpeciesSearchPrompt,
  showPickLocationFirstDialog,
  savePendingSpeciesDraft,
  consumePendingSpeciesDraft,
  applyPendingSpeciesDraft,
} from './form-state.js';
import {
  fetchResults,
  renderResults,
  chooseItem,
  updateSubtaxaCheckboxState,
} from './species-search.js';
import { commitObservation, renderActivityPills } from './observation-commit.js';
import {
  handleCopyAndOpen,
  handleCopyAo3,
  handleClear,
  handleDirectSend,
  oppdaterAoKoHint,
  aoSendingPagar,
  syncAo3PendingConfirmBanner,
  SEND_COUNTDOWN_MS,
} from './export-operations.js';
import { kobleAo2HjelpeKnapper } from './ao2-fields.js';
import { openShareDialog } from './share.js';
import { initAutocomplete } from './autocomplete.js';
import { initArbeidslisteOverforing } from './arbeidsliste-overforing.js';
import {
  getNetworkMode,
  cycleNetworkMode,
  isOfflineMode,
  syncNetworkModeToServiceWorker,
  getAllOfflineLocations,
  fetchLocationsWithNetworkMode,
  cleanupExpiredAreaTilesIfOnline,
  getExpiredOfflineAreas,
} from './offline-db.js';
import { hentAoMeldinger, totalAoMeldinger } from './ao-messages.js';
import { checkRarity } from './rarity.js';
import {
  byttAktivArtsgruppe,
  fyllArtsgruppeSkjema,
  artsgruppeVisningsnavn,
  normaliserArtsgruppeLister,
} from './gruppe-skjema.js';
import { initArtsgruppeVelger, urlForArtsgruppe } from './species-group-nav.js';
import { getActiveSearchGroupIds, isMultiSelectEnabled, getCheckedSpeciesGroupIds, shouldShowOnlyPrivateSites } from './species-group-prefs.js';
import { initTale } from './tale.js';
import { initFeltLayout } from './felt-layout.js';
import { initOnboardingTour } from './onboarding-tour.js';
import { hentAktivFellestur, forlatFellestur } from './fellestur-client.js';
import { lastSpeil } from './fellestur-sync.js';
import { lukkInnhentetListe } from './arbeidsliste-lokal.js';

// ============================================================
// Tilstand
// ============================================================
const appState = {
  selectedSpeciesGroup: '11',
  enabledSpeciesGroups: null,
  groupMeta: null,
  groupLists: null,
  searchPlaceholder: '',
  currentResults: [],
  activeIndex: -1,
  selectedSpecies: null,
  observations: [],
  currentPosition: null,
  currentPlaceName: '',
  currentPlaceId: null,
  currentPlaceCoords: null,
  currentPlaceIsMine: false,
  currentAoSites: [],
  unfilteredAoSites: [],
  lastBboxSites: [],
  currentAoSizeMeters: 1000,
  locationSortMode: 'avstand',
  etterregVisitKey: null,
  debounceTimer: null,
  locExpanded: true,
  _callbacks: null,
};

let dom = {};
let autocompleteCleanup = null;
let oppdaterOverforingsknapper = null;

function queryDom() {
  return {
    input: document.getElementById('search'),
    resultsEl: document.getElementById('results'),
    emptyMsgEl: document.getElementById('empty-msg'),
    statusDot: document.getElementById('status-dot'),
    statusText: document.getElementById('status-text'),
    resultCount: document.getElementById('result-count'),
    countInput: document.getElementById('count'),
    countEstimatedRow: document.getElementById('count-estimated-row'),
    countEstimatedCheckbox: document.getElementById('count-estimated'),
    countUnknownRow: document.getElementById('count-unknown-row'),
    countUnknownCheckbox: document.getElementById('count-unknown'),
    activitySelect: document.getElementById('activity'),
    activitySubmitBtn: document.getElementById('activity-submit'),
    activityPillsEl: document.getElementById('activity-pills'),
    ageSelect: document.getElementById('age'),
    genderSelect: document.getElementById('gender'),
    genderPairHint: document.getElementById('gender-pair-hint'),
    ageWrap: document.getElementById('age-wrap'),
    genderWrap: document.getElementById('gender-wrap'),
    ageGenderRow: document.getElementById('age-gender-row'),
    unitSelect: document.getElementById('unit'),
    discoveryMethodSelect: document.getElementById('discovery-method'),
    unitWrap: document.getElementById('unit-wrap'),
    discoveryMethodWrap: document.getElementById('discovery-method-wrap'),
    extraGroupFieldsRow: document.getElementById('group-extra-fields-row'),
    placeInput: document.getElementById('place'),
    locBtn: document.getElementById('loc-btn'),
    locMapBtn: document.getElementById('loc-map-btn'),
    createSiteBtn: document.getElementById('create-site-btn'),
    locDot: document.getElementById('loc-dot'),
    locText: document.getElementById('loc-text'),
    aoSitesEl: document.getElementById('ao-sites'),
    aoSitesDropdown: document.getElementById('ao-sites-dropdown'),
    obsListEl: document.getElementById('obs-list'),
    obsListCountEl: document.getElementById('obs-list-count'),
    obsListToolbar: document.getElementById('obs-list-toolbar'),
    showAllOnMapBtn: document.getElementById('show-all-on-map-btn'),
    exportBtn: document.getElementById('export-btn'),
    copyBtn: document.getElementById('copy-btn'),
    copyOpenBtn: document.getElementById('copy-open-btn'),
    copyAo3Btn: document.getElementById('copy-ao3-btn'),
    shareBtn: document.getElementById('share-btn'),
    clearBtn: document.getElementById('clear-btn'),
    aoDirectRow: document.getElementById('ao-direct-row'),
    aoDirectBtn: document.getElementById('ao-direct-btn'),
    aoDirectStatus: document.getElementById('ao-direct-status'),
    aoDirectAutoClear: document.getElementById('ao-direct-auto-clear'),
    aoLoginCta: document.getElementById('ao-login-cta'),
    aoKoHint: document.getElementById('ao-queue-hint'),
    sendEmptyHint: document.getElementById('send-empty-hint'),
    sectionLokasjon: document.querySelector('.section-lokasjon'),
    sectionObservasjon: document.querySelector('.section-observasjon'),
    sectionAktivitet: document.querySelector('.section-aktivitet'),
    sectionListe: document.querySelector('.section-liste'),
    sectionHandlinger: document.querySelector('.section-handlinger'),
    locPinned: document.getElementById('loc-pinned'),
    locPinnedName: document.getElementById('loc-pinned-name'),
    locPinnedVisit: document.getElementById('loc-pinned-visit'),
    locPinnedLabel: document.getElementById('loc-pinned-label'),
    locPinnedMapBtn: document.getElementById('loc-pinned-map-btn'),
    locChangeBtn: document.getElementById('loc-change-btn'),
    locFull: document.getElementById('loc-full'),
    privateSiteNotice: document.getElementById('private-site-notice'),
    modePill: document.getElementById('mode-pill'),
    modePillText: document.getElementById('mode-pill-text'),
    datetimeFields: document.getElementById('datetime-fields'),
    obsDate: document.getElementById('obs-date'),
    obsTime: document.getElementById('obs-time'),
    obsTimeTo: document.getElementById('obs-time-to'),
    offlineToggleBtn: document.getElementById('offline-mode-toggle'),
    offlineToggleText: document.getElementById('offline-mode-toggle-text'),
    extraUncertain: document.getElementById('extra-uncertain'),
    extraNotSpontaneous: document.getElementById('extra-not-spontaneous'),
    extraInteresting: document.getElementById('extra-interesting'),
    extraNotRefound: document.getElementById('extra-not-refound'),
    extraNotFound: document.getElementById('extra-not-found'),
    extraSecondhand: document.getElementById('extra-secondhand'),
    extraHideUntil: document.getElementById('extra-hide-until'),
    extraPrivateComment: document.getElementById('extra-private-comment'),
    extraComment: document.getElementById('extra-comment'),
    extraPhotoValue: document.getElementById('extra-photo-value'),
    rarityWarning: document.getElementById('rarity-warning'),
    rarityWarningHeader: document.getElementById('rarity-warning-header'),
    rarityWarningBody: document.getElementById('rarity-warning-body'),
  };
}

// ============================================================
// Hjelpere for private lokaliteter (alle ikke-fugl-artsgrupper)
// ============================================================
function hentEgnePrivateIder() {
  return getCachedPrivateSites()
    .map((s) => (s && s.id != null ? String(s.id) : null))
    .filter(Boolean);
}

function erIdEgenPrivat(siteId) {
  if (siteId == null || siteId === '') return false;
  const numId = Number(siteId);
  if (Number.isFinite(numId) && numId < 0) return true;
  const targetId = String(siteId);
  return getCachedPrivateSites().some((s) => s && s.id != null && String(s.id) === targetId);
}

function erValgtLokalitetPrivat() {
  if (!appState.currentPlaceName) return false;
  if (appState.currentPlaceIsMine) return true;
  return erIdEgenPrivat(appState.currentPlaceId);
}

function erIkkeFuglAktiv() {
  return String(appState.selectedSpeciesGroup || '').trim() !== '8';
}

function skalKunVisaPrivateLokalitetar() {
  return shouldShowOnlyPrivateSites(appState.selectedSpeciesGroup || '', appState.enabledSpeciesGroups);
}

function oppdaterPrivatLokalitetVarsel() {
  if (!dom.privateSiteNotice) return;
  const krevPrivatNo = skalKunVisaPrivateLokalitetar() || (erIkkeFuglAktiv() && Boolean(appState.selectedSpecies));
  if (!krevPrivatNo) {
    dom.privateSiteNotice.style.display = 'none';
    return;
  }
  const nn = isNynorsk();
  const gruppeNavn = artsgruppeVisningsnavn(appState.groupMeta, nn);
  dom.privateSiteNotice.textContent = t('species_group.private_only_notice', { name: gruppeNavn });
  dom.privateSiteNotice.style.display = erValgtLokalitetPrivat() ? 'none' : 'block';
}

function avvelgIkkePrivatLokalitetVedIkkeFugl(meta = appState.groupMeta) {
  if (!erIkkeFuglAktiv()) return false;
  const valgtNavn = (appState.currentPlaceName || dom.placeInput?.value || '').trim();
  if (!valgtNavn || erValgtLokalitetPrivat()) return false;

  if (appState.selectedSpecies) {
    appState._preserveSpeciesWithoutLocation = true;
  }
  avsluttEtterregistrering();
  appState.currentPlaceName = '';
  appState.currentPlaceId = null;
  appState.currentPlaceCoords = null;
  appState.currentPlaceIsMine = false;
  clearCurrentPlace();
  if (dom.placeInput) {
    dom.placeInput.value = '';
    dom.placeInput.dataset.autofilled = 'false';
  }
  oppdaterPrivatLokalitetsDropdown();
  expandLocation();
  oppdaterPrivatLokalitetVarsel();
  updateSectionStates(appState, dom);
  varsleLokalitetValgt();

  const nn = isNynorsk();
  const gruppeNavn = artsgruppeVisningsnavn(meta || appState.groupMeta, nn);
  showNoticeDialog({
    id: 'public-site-deselected-modal',
    icon: '📍',
    title: t('species_group.public_site_deselected_title'),
    message: t('species_group.public_site_deselected', { group: gruppeNavn, site: valgtNavn }),
    okText: t('common.ok'),
    closeOnBackdrop: false,
  });
  return true;
}

function erEtterregistreringsmodus() {
  return localStorage.getItem('afterRegistrationMode') === '1';
}

function collapseLocation() {
  if (!appState.currentPlaceName) return;
  appState.locExpanded = false;
  if (dom.locFull) dom.locFull.style.display = 'none';
  if (dom.locPinned) dom.locPinned.style.display = 'flex';
  if (dom.locPinnedName) dom.locPinnedName.textContent = appState.currentPlaceName;
  if (dom.sectionLokasjon) dom.sectionLokasjon.style.display = 'none';
}

function expandLocation() {
  appState.locExpanded = true;
  if (dom.locFull) dom.locFull.style.display = '';
  if (dom.locPinned) dom.locPinned.style.display = 'none';
  if (dom.sectionLokasjon) dom.sectionLokasjon.style.display = '';
}

function avsluttEtterregistrering() {
  appState.etterregVisitKey = null;
  if (dom.locPinnedVisit) {
    dom.locPinnedVisit.style.display = 'none';
    dom.locPinnedVisit.textContent = '';
  }
}

function extractPrivateSiteCoords(siteObj, { defaultPrivate = false } = {}) {
  if (!siteObj || typeof siteObj !== 'object') return null;
  const lat = parseFloat(siteObj.lat ?? siteObj.latitude ?? siteObj.y);
  const lon = parseFloat(siteObj.lon ?? siteObj.lng ?? siteObj.longitude ?? siteObj.x);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const acc = parseFloat(
    siteObj.raw?.accuracy ?? siteObj.raw?.Accuracy ?? siteObj.raw?.radius ?? siteObj.acc ?? siteObj.accuracy ?? siteObj.radius
  );
  const polygon =
    siteObj.raw?.isPolygon && Array.isArray(siteObj.raw.polygonCoordinates) && siteObj.raw.polygonCoordinates.length >= 3
      ? siteObj.raw.polygonCoordinates
      : Array.isArray(siteObj.polygon) && siteObj.polygon.length >= 3
        ? siteObj.polygon
        : null;
  const hasExplicitMine = typeof siteObj.isMine === 'boolean';
  const rawPriv = siteObj.raw?.isPrivate ?? siteObj.raw?.IsPrivate ?? siteObj.isPrivate;
  const hasExplicitPriv = rawPriv === true || rawPriv === 'true' || rawPriv === false || rawPriv === 'false';
  const isMine = hasExplicitMine ? siteObj.isMine : defaultPrivate;
  const isPrivate = hasExplicitPriv
    ? (rawPriv === true || rawPriv === 'true')
    : (isMine || defaultPrivate);
  const rawSuper = siteObj.isSuper ?? siteObj.raw?.isSuper ?? siteObj.raw?.IsSuper;
  const isSuper = rawSuper === true || rawSuper === 'true';
  return {
    lat,
    lon,
    ...(Number.isFinite(acc) && acc > 0 ? { acc } : {}),
    ...(polygon ? { polygon } : {}),
    isMine,
    isPrivate,
    ...(isSuper ? { isSuper: true } : {}),
  };
}

function findPrivateSiteCoordsInState(name, siteId = null) {
  const targetId = siteId != null && siteId !== '' ? String(siteId) : null;
  const targetName = (name || '').trim().toLowerCase();
  const pools = [
    { list: appState.currentAoSites, defaultPrivate: false },
    { list: appState.lastBboxSites, defaultPrivate: false },
    { list: appState.unfilteredAoSites, defaultPrivate: false },
    { list: getCachedPrivateSites(), defaultPrivate: true },
  ];
  for (const { list: pool, defaultPrivate } of pools) {
    if (!Array.isArray(pool)) continue;
    for (const s of pool) {
      if (!s || typeof s !== 'object') continue;
      const sid = s.id != null && s.id !== '' ? String(s.id) : null;
      const matches = targetId && sid
        ? sid === targetId
        : Boolean(targetName && typeof s.name === 'string' && s.name.trim().toLowerCase() === targetName);
      if (matches) {
        const coords = extractPrivateSiteCoords(s, { defaultPrivate });
        if (coords) return coords;
      }
    }
  }
  return null;
}

function varsleLokalitetValgt(detail = null) {
  document.dispatchEvent(
    detail ? new CustomEvent('lokalitet:valgt', { detail }) : new CustomEvent('lokalitet:valgt')
  );
}

function varsleLokalitetPosisjonOppdatert() {
  document.dispatchEvent(new CustomEvent('lokalitet:posisjon-oppdatert'));
}

function settValgtPrivatLokalitet(name, siteId = null, isMine = true, siteObj = null) {
  avsluttEtterregistrering();
  const erEgenPrivat = Boolean(isMine) || Boolean(siteObj?.isMine) || erIdEgenPrivat(siteId);
  const coords = extractPrivateSiteCoords(siteObj, { defaultPrivate: erEgenPrivat })
    || findPrivateSiteCoordsInState(name, siteId);
  const finalIsMine = erEgenPrivat || Boolean(coords?.isMine);
  const finalIsPrivate = finalIsMine || Boolean(coords?.isPrivate || siteObj?.isPrivate);
  if (coords && finalIsMine) {
    coords.isMine = true;
    if (coords.isPrivate !== false) coords.isPrivate = true;
  }
  appState.currentPlaceName = name;
  appState.currentPlaceId = siteId;
  appState.currentPlaceCoords = coords
    ? { ...coords, _placeName: (name || '').trim().toLowerCase(), _placeId: siteId != null ? String(siteId) : null }
    : null;
  appState.currentPlaceIsMine = finalIsMine;
  const tillattLokalitet = !skalKunVisaPrivateLokalitetar() || appState.currentPlaceIsMine;
  if (tillattLokalitet) {
    saveCurrentPlace(name, siteId, coords, { isMine: finalIsMine, isPrivate: finalIsPrivate });
  }
  if (dom.placeInput) {
    dom.placeInput.value = name;
    dom.placeInput.dataset.autofilled = 'true';
  }
  oppdaterPrivatLokalitetVarsel();
  updateSectionStates(appState, dom);
  if (tillattLokalitet) {
    collapseLocation();
    pulseSearchFieldAndFocus(appState, dom, {
      skipFocus: Boolean(appState.suppressAutoKbOnSiteSelect || appState.selectedSpecies),
    });
    varsleLokalitetValgt();
  }
}

function hentUfiltrerteLokaliteterForGruppe() {
  const privateSites = getCachedPrivateSites().map((s) => ({ ...s, isMine: true, isPrivate: true }));
  if (skalKunVisaPrivateLokalitetar()) return privateSites;
  if (Array.isArray(appState.lastBboxSites) && appState.lastBboxSites.length > 0) return appState.lastBboxSites;
  if (Array.isArray(appState.unfilteredAoSites) && appState.unfilteredAoSites.length > 0) return appState.unfilteredAoSites;
  if (Array.isArray(appState.currentAoSites) && appState.currentAoSites.length > 0) return appState.currentAoSites;
  return privateSites;
}

function oppdaterPrivatLokalitetsDropdown({ notifyMiniMap = true } = {}) {
  const onlyMine = skalKunVisaPrivateLokalitetar();
  const baseSites = hentUfiltrerteLokaliteterForGruppe();
  const visDropdown = !erEtterregistreringsmodus();
  if (!baseSites.length) {
    if (dom.aoSitesDropdown) {
      dom.aoSitesDropdown.innerHTML = '';
      dom.aoSitesDropdown.style.display = 'none';
    }
    appState.currentAoSites = [];
    if (notifyMiniMap) varsleLokalitetPosisjonOppdatert();
    return;
  }
  appState.currentAoSites = setAoSiteSuggestions(
    baseSites,
    appState.currentPosition,
    visDropdown ? dom.aoSitesDropdown : null,
    dom.aoSitesEl,
    dom.placeInput,
    (name, id, isMine, siteObj) => settValgtPrivatLokalitet(name, id, isMine !== false, siteObj),
    onlyMine ? 50000 : (appState.currentAoSizeMeters || 1000),
    'avstand',
    onlyMine
  );
  if (appState.currentPlaceName && !appState.currentPlaceCoords) {
    const coords = findPrivateSiteCoordsInState(appState.currentPlaceName, appState.currentPlaceId);
    if (coords) {
      appState.currentPlaceCoords = {
        ...coords,
        _placeName: appState.currentPlaceName.trim().toLowerCase(),
        _placeId: appState.currentPlaceId != null ? String(appState.currentPlaceId) : null,
      };
    }
  }
  if (notifyMiniMap) varsleLokalitetPosisjonOppdatert();
}

function hentGpsOgOppdaterPrivate() {
  if (!navigator.geolocation) {
    setLocationStatus(dom.locDot, dom.locText, 'error', t('location.geolocation_unsupported'));
    oppdaterPrivatLokalitetsDropdown();
    return;
  }
  setLocationStatus(dom.locDot, dom.locText, 'pending', t('location.fetching'));
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      appState.currentPosition = {
        lat: pos.coords.latitude,
        lon: pos.coords.longitude,
        accuracy: pos.coords.accuracy,
      };
      saveLastKnownPosition(appState.currentPosition);
      setLocationStatus(dom.locDot, dom.locText, 'ok', t('location.fetched_prefix'));
      updateCreateSiteBtnVisibility(dom.createSiteBtn, appState.currentPosition);
      oppdaterPrivatLokalitetsDropdown();
      if (!isOfflineMode()) {
        ensureAoPrivateSites()
          .then((ok) => {
            if (ok) oppdaterPrivatLokalitetsDropdown();
          })
          .catch(() => {});
        if (!skalKunVisaPrivateLokalitetar()) {
          const radius = Math.max(1000, Number(appState.currentAoSizeMeters) || 1000);
          fetchLocationsWithNetworkMode(appState.currentPosition.lat, appState.currentPosition.lon, radius, {
            ensureTokens: ensureAoPrivateSites,
            fetchOnline: fetchAoSitesCached,
            persistOpportunistic: true,
          })
            .then((res) => {
              const sites = Array.isArray(res?.sites) ? res.sites : [];
              if (sites.length > 0) {
                appState.lastBboxSites = sites;
                appState.unfilteredAoSites = sites;
                oppdaterPrivatLokalitetsDropdown();
              }
            })
            .catch(() => {});
        }
      }
    },
    (err) => {
      if (err && err.code === 1) {
        clearLastKnownPosition();
        appState.currentPosition = null;
      } else {
        appState.currentPosition = loadLastKnownPosition() || { ...DEFAULT_MAP_CENTER, isFallback: true };
      }
      setLocationStatus(dom.locDot, dom.locText, 'error', t('location.fetch_failed'));
      updateCreateSiteBtnVisibility(dom.createSiteBtn, appState.currentPosition);
      oppdaterPrivatLokalitetsDropdown();
    },
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
  );
}

// ============================================================
// Observasjonsliste (delt med index.html) og callbacks
// ============================================================
function saveState() {
  saveObservations(appState.observations);
}

function getListButtons() {
  return {
    exportBtn: dom.exportBtn,
    copyBtn: dom.copyBtn,
    copyOpenBtn: dom.copyOpenBtn,
    copyAo3Btn: dom.copyAo3Btn,
    shareBtn: dom.shareBtn,
    clearBtn: dom.clearBtn,
    aoDirectBtn: dom.aoDirectBtn,
    obsListToolbar: dom.obsListToolbar,
    showAllOnMapBtn: dom.showAllOnMapBtn,
  };
}

async function handleShowAllOnMap(customObservations = null, options = {}) {
  const observasjoner = Array.isArray(customObservations) ? customObservations : appState.observations;
  if (!observasjoner || !observasjoner.length) return;

  const offlineSites = await getAllOfflineLocations().catch(() => []);
  const kjenteLokaliteter = samleKjenteLokaliteterForFunnKart({
    currentAoSites: appState.currentAoSites,
    lastBboxSites: appState.lastBboxSites,
    unfilteredAoSites: appState.unfilteredAoSites,
    privateSites: getCachedPrivateSites(),
    cachedBboxSites: getCachedBboxSites(),
    offlineSites,
    currentPlaceName: appState.currentPlaceName,
    currentPlaceId: appState.currentPlaceId,
    currentPlaceCoords: appState.currentPlaceCoords,
    savedCurrentPlace: loadCurrentPlace(),
  });

  const { punkter, manglerKoordinater, totalObservasjoner } = samleFunnPerLokalitet(
    observasjoner,
    kjenteLokaliteter,
  );

  if (punkter.length === 0) {
    showToast(t('observations.map_no_coordinates'), { raw: true });
    return;
  }

  const hasCurrentPos = (
    appState.currentPosition &&
    typeof appState.currentPosition.lat === 'number' &&
    typeof appState.currentPosition.lon === 'number' &&
    !appState.currentPosition.isFallback
  );

  const fallbackReturnTo = byggReturTilListeUrl();
  const returnTo = (options && typeof options.returnTo === 'string' && options.returnTo.startsWith('/') && !options.returnTo.startsWith('//'))
    ? options.returnTo
    : fallbackReturnTo;
  const mapData = {
    mode: 'observations',
    observationPoints: punkter,
    missingCoordinateCount: manglerKoordinater.length,
    missingLocationNames: manglerKoordinater.map((m) => m.placeName),
    totalObservations: totalObservasjoner,
    userPosition: hasCurrentPos ? appState.currentPosition : null,
    returnTo,
  };

  const serializedMapData = JSON.stringify(mapData);
  try {
    localStorage.setItem('mapData', serializedMapData);
  } catch (e) {
    console.warn('Kunne ikke lagre mapData for funnoversikt, prøver etter å rydde bbox-cache:', e);
    try {
      localStorage.removeItem('ao_bbox_cache_v1');
      localStorage.setItem('mapData', serializedMapData);
    } catch (retryErr) {
      console.warn('Kunne ikke lagre mapData for funnoversikt etter opprydding:', retryErr);
    }
  }

  window.location.href = `/map.html?mode=funn&returnTo=${encodeURIComponent(returnTo)}`;
}

function doRenderObservations() {
  const buttons = getListButtons();
  renderObservations(appState.observations, dom.obsListEl, buttons, saveState);
  const tom = appState.observations.length === 0;
  if (tom) {
    Object.values(buttons).forEach((btn) => {
      if (btn) btn.disabled = true;
    });
  }
  if (dom.obsListCountEl) {
    const n = appState.observations.length;
    dom.obsListCountEl.textContent = n ? ` (${n})` : '';
  }
  const ftCountEl = document.getElementById('fellestur-mini-count');
  if (ftCountEl) {
    const n = appState.observations.length;
    ftCountEl.hidden = n <= 0;
    ftCountEl.textContent = n > 99 ? '99+' : String(n);
  }
  if (dom.sendEmptyHint) {
    dom.sendEmptyHint.style.display = tom ? 'block' : 'none';
  }
  oppdaterOverforingsknapper?.();
  syncAo3PendingConfirmBanner(appState.observations, dom, { ...getCallbacks(), showToast });
}

function berikObservasjonerMedNynorsk() {
  const arter = appState.observations.map((o) => o && o.species).filter(Boolean);
  if (!arter.length) return;
  berikArterMedNynorsk(arter, appState.selectedSpeciesGroup || '8')
    .then((endret) => {
      if (endret) doRenderObservations();
    })
    .catch(() => {});
}

function getCallbacks() {
  return {
    getSpeciesGroup: () => appState.selectedSpeciesGroup,
    getSpeciesGroups: () => getActiveSearchGroupIds(appState.selectedSpeciesGroup, appState.enabledSpeciesGroups),
    onSpeciesGroupSwitch: (newGroupId) => byttAktivArtsgruppe(newGroupId, appState, dom, {
      commitFn: commitFromActivity,
      updateSectionStates: () => updateSectionStates(appState, dom),
      afterSwitch: (_gid, meta) => {
        const nn = isNynorsk();
        const gruppeNavn = artsgruppeVisningsnavn(meta, nn);
        appState.searchPlaceholder = t('species_group.search_placeholder_generic', { name: gruppeNavn.toLowerCase() });
        document.title = `Kryss – ${gruppeNavn}`;
        const obsLegend = document.getElementById('obs-section-legend');
        if (obsLegend) {
          obsLegend.textContent = t('species_group.register_legend', { icon: meta?.icon || '🌿', name: gruppeNavn.toLowerCase() });
        }
        avvelgIkkePrivatLokalitetVedIkkeFugl(meta);
        oppdaterPrivatLokalitetsDropdown();
        oppdaterPrivatLokalitetVarsel();
        if (!skalKunVisaPrivateLokalitetar() && !isOfflineMode()) {
          const hasPublicPool =
            (Array.isArray(appState.lastBboxSites) && appState.lastBboxSites.some((s) => s && !s.isMine)) ||
            (Array.isArray(appState.unfilteredAoSites) && appState.unfilteredAoSites.some((s) => s && !s.isMine));
          const pos = appState.currentPosition || loadLastKnownPosition();
          if (!hasPublicPool && pos && typeof pos.lat === 'number' && typeof pos.lon === 'number') {
            const radius = Math.max(1000, Number(appState.currentAoSizeMeters) || 1000);
            fetchLocationsWithNetworkMode(pos.lat, pos.lon, radius, {
              ensureTokens: ensureAoPrivateSites,
              fetchOnline: fetchAoSitesCached,
              persistOpportunistic: true,
            })
              .then((res) => {
                if (skalKunVisaPrivateLokalitetar()) return;
                const sites = Array.isArray(res?.sites) ? res.sites : [];
                if (sites.length > 0) {
                  appState.lastBboxSites = sites;
                  appState.unfilteredAoSites = sites;
                  oppdaterPrivatLokalitetsDropdown();
                }
              })
              .catch(() => {});
          }
        }
      },
    }),
    onSpeciesSelected: (_item, gid) => {
      if (String(gid || appState.selectedSpeciesGroup || '8').trim() !== '8') {
        avvelgIkkePrivatLokalitetVedIkkeFugl(appState.groupMeta);
        oppdaterPrivatLokalitetVarsel();
      }
    },
    updateStatus: (mode, text, html) => setStatus(dom.statusDot, dom.statusText, mode, text, html),
    updateLocationStatus: (mode, text) => setLocationStatus(dom.locDot, dom.locText, mode, text),
    renderResults: () => renderResults(appState, dom),
    doRenderObservations,
    saveState,
    lesLagretListe: lesArbeidslisteForOverforing,
    updateSectionStates: () => updateSectionStates(appState, dom),
    checkRarity: () => checkRarity(appState, dom),
    expandLocation: () => expandLocation(),
    selectLocation: (name, siteId, isMine, siteObj) => settValgtPrivatLokalitet(name, siteId, isMine !== false, siteObj),
    doCommit: () => commitFromActivity(),
    showObservationsOnMap: (obsList, options) => handleShowAllOnMap(obsList, options),
  };
}

function commitFromActivity() {
  const place = (dom.placeInput && dom.placeInput.value.trim()) || (appState.currentPlaceName || '').trim();
  if (!place) {
    showPickLocationFirstDialog();
    return;
  }
  if (String(appState.selectedSpeciesGroup || '') !== '8' && !erValgtLokalitetPrivat()) {
    expandLocation();
    oppdaterPrivatLokalitetVarsel();
    showToast(dom.privateSiteNotice ? dom.privateSiteNotice.textContent : t('index.species_group.private_site_toast'), {
      raw: true,
      borderColor: '#f59e0b',
      duration: 3000,
    });
    return;
  }
  commitObservation(appState, dom, getCallbacks());
}

function apneKartForAktivGruppe(ryddVentende = true) {
  if (ryddVentende) {
    hentOgFjernVentendeKartvalg();
    hentOgFjernVentendeEditKartvalg();
    savePendingSpeciesDraft(appState, dom);
  } else {
    consumePendingSpeciesDraft();
  }
  const kunPrivate = skalKunVisaPrivateLokalitetar();
  const privateSites = getCachedPrivateSites().map((s) => ({ ...s, isMine: true, isPrivate: true }));
  const sitesForMap = kunPrivate
    ? privateSites
    : (appState.currentAoSites && appState.currentAoSites.length > 0 ? appState.currentAoSites : privateSites);
  const returnTo = urlForArtsgruppe(appState.selectedSpeciesGroup);
  const mapOptions = {
    ...(kunPrivate ? { hideOthersPrivate: true } : {}),
    ...(appState.miniMapView
      && typeof appState.miniMapView.lat === 'number'
      && typeof appState.miniMapView.lon === 'number'
      ? { initialView: { ...appState.miniMapView } }
      : {}),
  };
  openMapPage(appState.currentPosition, sitesForMap, 1000, appState.selectedSpeciesGroup, returnTo, mapOptions);
}

function apneGruppeRedigeringForBesok(visitKey, utkast = null) {
  const erEtterreg = appState.etterregVisitKey === visitKey;
  const erApentBesokHer = !appState.etterregVisitKey && !!(appState.currentPlaceName || '').trim()
    && findOpenVisitId(appState.observations, appState.currentPlaceName, appState.currentPlaceId) === visitKey;

  apneGruppeRedigering({
    observations: appState.observations,
    visitKey,
    utkast,
    lagre: saveState,
    varsle: showToast,
    sendingPagar: aoSendingPagar,
    hentPosisjon: () => appState.currentPosition,
    velgFraKart: (nyttUtkast) => {
      lagreVentendeKartvalg(nyttUtkast);
      apneKartForAktivGruppe(false);
    },
    etterLagring: ({ nyVisitKey, sted }) => {
      if (sted && (erEtterreg || erApentBesokHer)) {
        const coords = findPrivateSiteCoordsInState(sted.navn, sted.id ?? null);
        appState.currentPlaceName = sted.navn;
        appState.currentPlaceId = sted.id ?? null;
        if (coords) {
          appState.currentPlaceCoords = {
            ...coords,
            _placeName: String(sted.navn || '').trim().toLowerCase(),
            _placeId: sted.id != null ? String(sted.id) : null,
          };
        }
        saveCurrentPlace(sted.navn, appState.currentPlaceId, coords, { isMine: true, isPrivate: true });
        if (dom.placeInput) {
          dom.placeInput.value = sted.navn;
          dom.placeInput.dataset.autofilled = 'true';
        }
      }
      if (erEtterreg) appState.etterregVisitKey = nyVisitKey;
      doRenderObservations();
    },
  });
}

// ============================================================
// Header-status (AO-innlogging, meldinger, nettverksmodus, felt/etterreg)
// ============================================================
function oppdaterAoStatus() {
  const dot = document.getElementById('ao-status-dot');
  let username = '';
  let hasCredentials = false;
  try {
    username = (localStorage.getItem('ao_username') || '').trim();
    hasCredentials = Boolean(username && hasActiveAoLogin());
  } catch (_) {}
  const innlogget = hasCredentials || hasActiveAoLogin();
  if (dot) {
    // Samme kompakte initial-badge som i fugle-versjonen (main.js)
    const initials = hasCredentials
      ? Array.from(username).slice(0, 2).join('').trim().toUpperCase()
      : '';
    const visInnlogget = Boolean(initials);
    dot.classList.toggle('online', visInnlogget);
    if (visInnlogget) {
      dot.textContent = initials;
      dot.title = t('main.ao_badge.logged_in_title', { navn: username });
      dot.setAttribute('aria-label', t('main.ao_badge.logged_in_aria', { navn: username }));
    } else {
      dot.textContent = t('index.login_short');
      dot.title = t('main.ao_badge.logged_out_title');
      dot.setAttribute('aria-label', t('main.ao_badge.logged_out_aria'));
    }
  }
  if (dom.aoDirectRow) dom.aoDirectRow.style.display = hasCredentials ? 'block' : 'none';
  if (dom.aoLoginCta) dom.aoLoginCta.style.display = hasCredentials ? 'none' : 'flex';
  if (!hasCredentials) {
    const mailLink = document.getElementById('ao-mail-link');
    if (mailLink) mailLink.style.display = 'none';
  }
  return innlogget;
}

async function oppdaterAoMeldingBadge() {
  const link = document.getElementById('ao-mail-link');
  const countEl = document.getElementById('ao-mail-badge-count');
  if (!link || !countEl || isOfflineMode()) return;
  try {
    const data = await hentAoMeldinger();
    const total = totalAoMeldinger(data);
    if (total <= 0) {
      link.style.display = 'none';
      return;
    }
    countEl.textContent = total > 99 ? '99+' : String(total);
    const label = t('main.ao_mail.aria_label', { n: total });
    link.setAttribute('aria-label', label);
    link.title = label;
    link.style.display = 'flex';
  } catch (_) {
    link.style.display = 'none';
  }
}

const EXPIRED_MAP_ALERT_DISMISS_KEY = 'kryss_expired_map_alert_dismissed';

async function oppdaterUtloptKartVarsel({ runCleanup = false } = {}) {
  const wrap = document.getElementById('offline-expired-alert');
  const link = document.getElementById('offline-expired-link');
  const badge = document.getElementById('offline-expired-badge');
  const dismissBtn = document.getElementById('offline-expired-dismiss');
  if (!wrap || !link || !badge) return;

  if (dismissBtn && !dismissBtn.dataset.bound) {
    dismissBtn.dataset.bound = '1';
    dismissBtn.addEventListener('click', () => {
      try { sessionStorage.setItem(EXPIRED_MAP_ALERT_DISMISS_KEY, '1'); } catch (_) {}
      wrap.hidden = true;
    });
  }

  const isOnline = !isOfflineMode() && (typeof navigator === 'undefined' || navigator.onLine !== false);
  if (!isOnline) {
    wrap.hidden = true;
    return;
  }

  let dismissed = false;
  try {
    dismissed = sessionStorage.getItem(EXPIRED_MAP_ALERT_DISMISS_KEY) === '1';
  } catch (_) {}

  try {
    if (runCleanup) {
      await cleanupExpiredAreaTilesIfOnline({ isOnline: true });
    }
    const expired = await getExpiredOfflineAreas();
    if (!expired.length || dismissed) {
      wrap.hidden = true;
      return;
    }
    const count = expired.length;
    badge.textContent = count > 9 ? '9+' : String(count);
    const label = count === 1
      ? t('header.expired_maps_one_aria')
      : t('header.expired_maps_aria', { n: count });
    link.setAttribute('aria-label', label);
    link.title = label;
    wrap.hidden = false;
  } catch (_) {
    wrap.hidden = true;
  }
}

function updateModeUI() {
  const isAfter = erEtterregistreringsmodus();
  document.body?.classList.toggle('felt-after-mode', isAfter);
  if (dom.modePillText) {
    dom.modePillText.textContent = isAfter ? t('main.mode.after') : t('main.mode.field');
  }
  if (dom.modePill) {
    dom.modePill.title = t('main.mode_pill.title');
    dom.modePill.className = isAfter ? 'pill mode-pill after-mode' : 'pill mode-pill field-mode';
    dom.modePill.setAttribute('aria-label', isAfter ? t('main.mode_pill.aria_after') : t('main.mode_pill.aria_field'));
  }
  if (dom.datetimeFields) {
    dom.datetimeFields.style.display = isAfter ? 'block' : 'none';
  }
  if (isAfter && dom.obsDate && !dom.obsDate.value) {
    const d = new Date();
    dom.obsDate.value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
}

function updateNetworkModeUI() {
  const mode = getNetworkMode();
  if (!dom.offlineToggleBtn || !dom.offlineToggleText) return;
  dom.offlineToggleBtn.dataset.networkMode = mode;
  if (mode === 'offline') {
    dom.offlineToggleText.textContent = 'Offline';
    dom.offlineToggleBtn.className = 'pill offline-toggle-pill is-offline';
  } else if (mode === 'online') {
    dom.offlineToggleText.textContent = 'Online';
    dom.offlineToggleBtn.className = 'pill offline-toggle-pill is-online';
  } else {
    dom.offlineToggleText.textContent = 'Hybrid';
    dom.offlineToggleBtn.className = 'pill offline-toggle-pill is-hybrid';
  }
  syncNetworkModeToServiceWorker(mode).catch(() => {});
}

// ============================================================
// Event listeners
// ============================================================
function setupEventListeners() {
  const callbacks = getCallbacks();

  if (dom.modePill) {
    dom.modePill.addEventListener('click', () => {
      const next = erEtterregistreringsmodus() ? '0' : '1';
      localStorage.setItem('afterRegistrationMode', next);
      updateModeUI();
      oppdaterPrivatLokalitetsDropdown();
      showToast(next === '1' ? t('main.mode.switched_after') : t('main.mode.switched_field'), {
        duration: MODE_SPLASH_DURATION_MS,
      });
    });
  }

  if (dom.offlineToggleBtn) {
    dom.offlineToggleBtn.addEventListener('click', () => {
      cycleNetworkMode();
      updateNetworkModeUI();
      oppdaterUtloptKartVarsel({ runCleanup: true });
    });
  }
  window.addEventListener('online', () => {
    oppdaterUtloptKartVarsel({ runCleanup: true });
  });

  const aoNavBtn = document.getElementById('artsobservasjoner-nav-btn');
  if (aoNavBtn) {
    aoNavBtn.addEventListener('click', () => {
      if (isOfflineMode()) {
        showOfflineNotAvailableDialog(t('main.nav.artsobservasjoner'));
        return;
      }
      window.location.href = '/artsobservasjoner.html';
    });
  }

  if (dom.locBtn) {
    dom.locBtn.addEventListener('click', () => hentGpsOgOppdaterPrivate());
  }
  if (dom.locMapBtn) {
    dom.locMapBtn.addEventListener('click', apneKartForAktivGruppe);
  }
  if (dom.locPinnedMapBtn) {
    dom.locPinnedMapBtn.addEventListener('click', apneKartForAktivGruppe);
  }
  const locPinnedNaermesteBtn = document.getElementById('loc-pinned-naermeste-btn');
  if (locPinnedNaermesteBtn) {
    locPinnedNaermesteBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (locPinnedNaermesteBtn.disabled) return;
      locPinnedNaermesteBtn.disabled = true;
      try {
        await velgNaermesteLokalitet({
          appState,
          settLokalitet: settValgtPrivatLokalitet,
          onlyPrivate: skalKunVisaPrivateLokalitetar(),
        });
      } finally {
        locPinnedNaermesteBtn.disabled = false;
      }
    });
  }
  if (dom.locChangeBtn) {
    dom.locChangeBtn.addEventListener('click', expandLocation);
  }
  if (dom.locPinnedLabel) {
    dom.locPinnedLabel.addEventListener('click', expandLocation);
  }

  if (dom.placeInput) {
    dom.placeInput.addEventListener('input', () => {
      avsluttEtterregistrering();
      appState.currentPlaceId = null;
      appState.currentPlaceIsMine = false;
      appState.currentPlaceName = dom.placeInput.value;
      dom.placeInput.dataset.autofilled = 'false';
      if (!appState.currentPlaceName.trim()) {
        clearCurrentPlace();
      }
      oppdaterPrivatLokalitetVarsel();
      updateSectionStates(appState, dom);
    });
  }

  if (dom.input) {
    bindLockedSpeciesSearchPrompt(dom);
    dom.input.addEventListener('input', () => {
      if (!dom.input.value.trim()) {
        delete appState._preserveSpeciesWithoutLocation;
      }
      if (dom.input.dataset.pendingClear === 'true') {
        delete dom.input.dataset.pendingClear;
        delete appState._preserveSpeciesWithoutLocation;
        appState.selectedSpecies = null;
        appState.voiceConfirmPending = false;
        delete dom.input.dataset.voiceConfirmPending;
        dom.input.classList.remove('species-selected');
      } else if (appState.selectedSpecies || appState.voiceConfirmPending) {
        delete appState._preserveSpeciesWithoutLocation;
        appState.selectedSpecies = null;
        appState.voiceConfirmPending = false;
        delete dom.input.dataset.voiceConfirmPending;
        dom.input.classList.remove('species-selected');
      }
      clearTimeout(appState.debounceTimer);
      appState.debounceTimer = setTimeout(() => {
        fetchResults(dom.input.value, appState, dom, callbacks);
      }, 180);
      updateSectionStates(appState, dom);
    });

    dom.input.addEventListener('focus', () => {
      if (dom.input.dataset.pendingClear === 'true' || appState.selectedSpecies) {
        dom.input.select();
      }
    });

    dom.input.addEventListener('keydown', (e) => {
      if (!appState.currentResults.length) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        appState.activeIndex = Math.min(appState.activeIndex + 1, appState.currentResults.length - 1);
        renderResults(appState, dom);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        appState.activeIndex = Math.max(appState.activeIndex - 1, 0);
        renderResults(appState, dom);
      } else if (e.key === 'Enter' && appState.activeIndex >= 0) {
        e.preventDefault();
        chooseItem(appState.activeIndex, appState, dom, callbacks);
      } else if (e.key === 'Escape') {
        appState.currentResults = [];
        appState.activeIndex = -1;
        renderResults(appState, dom);
      }
    });
  }

  const includeSubtaxa = document.getElementById('include-subtaxa');
  if (includeSubtaxa) {
    includeSubtaxa.addEventListener('change', () => {
      if (dom.input && dom.input.value.trim().length >= 2) {
        fetchResults(dom.input.value, appState, dom, callbacks);
      }
    });
  }

  document.addEventListener('species-groups:changed', () => {
    const activeGroupIds = getActiveSearchGroupIds(appState.selectedSpeciesGroup, appState.enabledSpeciesGroups);
    preloadSpeciesGroupLists(activeGroupIds).catch(() => {});
    const currentGid = String(appState.selectedSpeciesGroup || '8').trim();
    if (activeGroupIds.length > 0 && !activeGroupIds.includes(currentGid)) {
      const selectedGid = appState.selectedSpecies?.speciesGroupId != null
        ? String(appState.selectedSpecies.speciesGroupId).trim()
        : '';
      if (appState.selectedSpecies && (!selectedGid || !activeGroupIds.includes(selectedGid))) {
        appState.selectedSpecies = null;
        delete appState._preserveSpeciesWithoutLocation;
        if (dom.input) {
          dom.input.value = '';
          delete dom.input.dataset.pendingClear;
          dom.input.classList.remove('species-selected', 'is-marked');
        }
      }
      callbacks.onSpeciesGroupSwitch(activeGroupIds[0]);
    }
    if (skalKunVisaPrivateLokalitetar()) {
      avvelgIkkePrivatLokalitetVedIkkeFugl(appState.groupMeta);
    }
    oppdaterPrivatLokalitetsDropdown();
    oppdaterPrivatLokalitetVarsel();
    if (!skalKunVisaPrivateLokalitetar() && !isOfflineMode()) {
      const hasPublicPool =
        (Array.isArray(appState.lastBboxSites) && appState.lastBboxSites.some((s) => s && !s.isMine)) ||
        (Array.isArray(appState.unfilteredAoSites) && appState.unfilteredAoSites.some((s) => s && !s.isMine));
      const pos = appState.currentPosition || loadLastKnownPosition();
      if (!hasPublicPool && pos && typeof pos.lat === 'number' && typeof pos.lon === 'number') {
        const radius = Math.max(1000, Number(appState.currentAoSizeMeters) || 1000);
        fetchLocationsWithNetworkMode(pos.lat, pos.lon, radius, {
          ensureTokens: ensureAoPrivateSites,
          fetchOnline: fetchAoSitesCached,
          persistOpportunistic: true,
        })
          .then((res) => {
            if (skalKunVisaPrivateLokalitetar()) return;
            const sites = Array.isArray(res?.sites) ? res.sites : [];
            if (sites.length > 0) {
              appState.lastBboxSites = sites;
              appState.unfilteredAoSites = sites;
              oppdaterPrivatLokalitetsDropdown();
            }
          })
          .catch(() => {});
      }
    }
    if (dom.input && dom.input.value.trim() && !appState.selectedSpecies) {
      fetchResults(dom.input.value, appState, dom, callbacks);
    }
    updateSectionStates(appState, dom);
  });

  document.addEventListener('felt:mini-map-sites-loaded', (e) => {
    if (!skalKunVisaPrivateLokalitetar() && (e?.detail?.count || 0) > 0) {
      oppdaterPrivatLokalitetsDropdown({ notifyMiniMap: false });
    }
  });

  if (dom.countInput) {
    dom.countInput.addEventListener('input', () => updateSectionStates(appState, dom));
    dom.countInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commitFromActivity();
      }
    });
  }

  if (dom.countUnknownCheckbox) {
    dom.countUnknownCheckbox.addEventListener('change', () => updateSectionStates(appState, dom));
  }

  if (dom.activitySubmitBtn) {
    dom.activitySubmitBtn.addEventListener('click', commitFromActivity);
  }

  if (dom.aoDirectAutoClear) {
    dom.aoDirectAutoClear.checked = loadAoDirectAutoClear();
    dom.aoDirectAutoClear.addEventListener('change', () => {
      saveAoDirectAutoClear(dom.aoDirectAutoClear.checked);
    });
  }

  if (dom.aoDirectBtn) {
    dom.aoDirectBtn.addEventListener('click', () => {
      handleDirectSend(appState.observations, dom, callbacks, { countdownMs: SEND_COUNTDOWN_MS });
    });
  }

  if (dom.copyOpenBtn) {
    dom.copyOpenBtn.addEventListener('click', () => handleCopyAndOpen(appState.observations, dom));
  }

  if (dom.copyAo3Btn) {
    dom.copyAo3Btn.addEventListener('click', () => handleCopyAo3(appState.observations, dom, getCallbacks()));
  }
  kobleAo2HjelpeKnapper();

  if (dom.shareBtn) {
    dom.shareBtn.addEventListener('click', () => openShareDialog(appState.observations));
  }

  if (dom.clearBtn) {
    dom.clearBtn.addEventListener('click', () => {
      handleClear(appState.observations, dom, callbacks);
    });
  }

  if (dom.showAllOnMapBtn) {
    dom.showAllOnMapBtn.addEventListener('click', handleShowAllOnMap);
  }

  document.addEventListener('obs:medobs-alle', (e) => {
    const nye = (e.detail && e.detail.coObservers) || [];
    if (!nye.length || !appState.observations.length) return;
    appState.observations.forEach((obs) => {
      obs.coObservers = leggTilMedobservatorer(obs.coObservers, nye);
    });
    saveObservations(appState.observations);
    doRenderObservations();
    e.detail.antall = appState.observations.length;
  });

  document.addEventListener('obs:rediger-gruppe', (e) => {
    const visitKey = e.detail && e.detail.visitKey;
    if (!visitKey) return;
    if (aoSendingPagar()) {
      showToast(t('observations.group_edit.sending_in_progress'), { raw: true, borderColor: '#f59e0b', duration: 3500 });
      return;
    }
    apneGruppeRedigeringForBesok(visitKey);
  });

  window.addEventListener('pageshow', (e) => {
    try {
      const hand = localStorage.getItem('ao_hand_v1') === 'left' ? 'left' : 'right';
      document.body.dataset.hand = hand;
    } catch (_) {}
    if (e.persisted) {
      hentOgFjernVentendeKartvalg();
      hentOgFjernVentendeEditKartvalg();
      const egneIder = hentEgnePrivateIder();
      const { place: lagretPrivat } = resolveCurrentPlaceForSpeciesGroup(
        skalKunVisaPrivateLokalitetar() ? appState.selectedSpeciesGroup : '8',
        egneIder
      );
      if (lagretPrivat) {
        const erEgen = isPrivatePlace(lagretPrivat, egneIder);
        const coords = lagretPrivat.coords || findPrivateSiteCoordsInState(lagretPrivat.placeName, lagretPrivat.placeId);
        const erPrivat = erEgen || Boolean(lagretPrivat.isPrivate || coords?.isPrivate);
        appState.currentPlaceName = lagretPrivat.placeName;
        appState.currentPlaceId = lagretPrivat.placeId;
        appState.currentPlaceCoords = coords
          ? { ...coords, isMine: erEgen, isPrivate: erPrivat, _placeName: lagretPrivat.placeName.trim().toLowerCase(), _placeId: lagretPrivat.placeId != null ? String(lagretPrivat.placeId) : null }
          : null;
        appState.currentPlaceIsMine = erEgen;
        if (dom.placeInput) {
          dom.placeInput.value = lagretPrivat.placeName;
          dom.placeInput.dataset.autofilled = 'true';
        }
        collapseLocation();
      } else {
        appState.currentPlaceName = '';
        appState.currentPlaceId = null;
        appState.currentPlaceCoords = null;
        appState.currentPlaceIsMine = false;
        if (dom.placeInput) {
          dom.placeInput.value = '';
          dom.placeInput.dataset.autofilled = 'false';
        }
        expandLocation();
      }
      oppdaterPrivatLokalitetVarsel();
      varsleLokalitetValgt({ suppressAutoKb: true });
    }
    applyTranslations(document);
    updateSectionStates(appState, dom);
    oppdaterAoStatus();
    updateNetworkModeUI();
    oppdaterUtloptKartVarsel();
  });

  document.addEventListener('i18n:language-changed', () => {
    const nn = isNynorsk();
    const chosen = appState.groupMeta;
    if (chosen) {
      const gruppeNavn = artsgruppeVisningsnavn(chosen, nn);
      appState.searchPlaceholder = t('species_group.search_placeholder_generic', { name: gruppeNavn.toLowerCase() });
      document.title = `Kryss – ${gruppeNavn}`;
      const obsLegend = document.getElementById('obs-section-legend');
      if (obsLegend) {
        obsLegend.textContent = t('species_group.register_legend', { icon: chosen.icon || '🌿', name: gruppeNavn.toLowerCase() });
      }
    }
    if (appState.groupLists) {
      const prevAct = dom.activitySelect?.value || '';
      const prevAge = dom.ageSelect?.value || '';
      const prevGender = dom.genderSelect?.value || '';
      const prevUnit = dom.unitSelect?.value || '';
      const prevMethod = dom.discoveryMethodSelect?.value || '';
      fyllArtsgruppeSkjema(appState.groupLists, {
        activitySelect: dom.activitySelect,
        ageSelect: dom.ageSelect,
        genderSelect: dom.genderSelect,
        unitSelect: dom.unitSelect,
        discoveryMethodSelect: dom.discoveryMethodSelect,
        ageWrap: dom.ageWrap,
        genderWrap: dom.genderWrap,
        ageGenderRow: dom.ageGenderRow,
        unitWrap: dom.unitWrap,
        discoveryMethodWrap: dom.discoveryMethodWrap,
        extraRow: dom.extraGroupFieldsRow,
      }, {
        activity: prevAct,
        age: prevAge,
        gender: prevGender,
        unit: prevUnit,
        discoveryMethod: prevMethod,
        allowDefaultSelected: false,
      });
    }
    renderActivityPills(dom, commitFromActivity, appState.selectedSpeciesGroup, chosen?.defaultPills || null);
    oppdaterPrivatLokalitetVarsel();
    updateModeUI();
    updateNetworkModeUI();
    updateSectionStates(appState, dom);
    if (appState.selectedSpecies && dom.input && dom.input.value.trim()) {
      dom.input.value = speciesDisplayName(appState.selectedSpecies) || appState.selectedSpecies.taxonName || '';
    }
    if (Array.isArray(appState.currentResults) && appState.currentResults.length > 0) {
      renderResults(appState, dom);
    }
    doRenderObservations();
  });

  document.addEventListener('obs:bruk-lokalitet', (e) => {
    const placeName = ((e.detail && e.detail.placeName) || '').trim();
    if (!placeName) return;
    const placeId = (e.detail && e.detail.placeId) || null;
    if (skalKunVisaPrivateLokalitetar() && !erIdEgenPrivat(placeId)) {
      showToast(dom.privateSiteNotice ? dom.privateSiteNotice.textContent : '', {
        raw: true,
        borderColor: '#f59e0b',
        duration: 3000,
      });
      return;
    }
    const coords = findPrivateSiteCoordsInState(placeName, placeId);
    const erEgen = Boolean(coords?.isMine) || erIdEgenPrivat(placeId);
    const erPrivat = erEgen || Boolean(coords?.isPrivate);
    appState.currentPlaceName = placeName;
    appState.currentPlaceId = placeId;
    appState.currentPlaceCoords = coords
      ? { ...coords, _placeName: placeName.toLowerCase(), _placeId: placeId != null ? String(placeId) : null }
      : null;
    appState.currentPlaceIsMine = erEgen;
    appState.etterregVisitKey = (e.detail && e.detail.visitKey) || null;
    saveCurrentPlace(placeName, placeId, coords, { isMine: erEgen, isPrivate: erPrivat });
    if (dom.placeInput) {
      dom.placeInput.value = placeName;
      dom.placeInput.dataset.autofilled = 'true';
    }
    oppdaterPrivatLokalitetVarsel();
    collapseLocation();
    updateSectionStates(appState, dom);
    varsleLokalitetValgt();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    pulseSearchFieldAndFocus(appState, dom);
  });

  window.addEventListener('storage', (e) => {
    if (e.key === 'ao_tokens' || e.key === 'ao_username') {
      oppdaterAoStatus();
    } else if (e.key === 'fugleobservasjoner_v1') {
      appState.observations.splice(0, appState.observations.length, ...loadObservations());
      berikObservasjonerMedNynorsk();
      doRenderObservations();
      updateSectionStates(appState, dom);
    }
  });
}

// ============================================================
// Oppstart
// ============================================================
async function init() {
  dom = queryDom();
  appState._callbacks = getCallbacks();

  const index = await loadSpeciesGroupsIndex();
  const enabledNonBird = (index.groups || []).filter((g) => g && g.enabled && String(g.id) !== '8');

  const params = new URLSearchParams(window.location.search);
  const requestedGroup = (params.get('gruppe') || '').trim();
  if (requestedGroup === '8') {
    try { localStorage.setItem('activeSpeciesGroup_v1', '8'); } catch (_) {}
    window.location.replace('/');
    return;
  }

  const chosen =
    enabledNonBird.find((g) => String(g.id) === requestedGroup) ||
    enabledNonBird[0] ||
    { id: '11', nameNb: 'Pattedyr', nameNn: 'Pattedyr', icon: '🦌', enabled: true };

  appState.selectedSpeciesGroup = String(chosen.id);
  appState.groupMeta = chosen;
  try { localStorage.setItem('activeSpeciesGroup_v1', appState.selectedSpeciesGroup); } catch (_) {}

  const nn = isNynorsk();
  const gruppeNavn = artsgruppeVisningsnavn(chosen, nn);
  appState.searchPlaceholder = t('species_group.search_placeholder_generic', { name: gruppeNavn.toLowerCase() });
  document.title = `Kryss – ${gruppeNavn}`;

  const obsLegend = document.getElementById('obs-section-legend');
  if (obsLegend) {
    obsLegend.textContent = t('species_group.register_legend', { icon: chosen.icon || '🌿', name: gruppeNavn.toLowerCase() });
  }

  applyTranslations(document);

  const { groups: enabledGroups } = await initArtsgruppeVelger({
    currentGroupId: appState.selectedSpeciesGroup,
    triggerBtn: document.getElementById('species-group-trigger'),
    iconEl: document.getElementById('species-group-icon'),
  });
  appState.enabledSpeciesGroups = enabledGroups;
  if (isMultiSelectEnabled() && !localStorage.getItem('selectedLocation')) {
    const activeIds = getCheckedSpeciesGroupIds(enabledGroups, appState.selectedSpeciesGroup);
    if (activeIds.length > 0 && !activeIds.includes(appState.selectedSpeciesGroup) && activeIds[0] === '8') {
      try { localStorage.setItem('activeSpeciesGroup_v1', '8'); } catch (_) {}
      window.location.replace('/');
      return;
    }
  }
  preloadSpeciesGroupLists(
    getActiveSearchGroupIds(appState.selectedSpeciesGroup, appState.enabledSpeciesGroups)
  ).catch(() => {});

  // Fyll datadrevet skjema for vald artsgruppe
  const rawLister = await loadSpeciesGroupLists(appState.selectedSpeciesGroup);
  const lister = normaliserArtsgruppeLister(appState.selectedSpeciesGroup, rawLister);
  appState.groupLists = lister;
  fyllArtsgruppeSkjema(lister, {
    activitySelect: dom.activitySelect,
    ageSelect: dom.ageSelect,
    genderSelect: dom.genderSelect,
    unitSelect: dom.unitSelect,
    discoveryMethodSelect: dom.discoveryMethodSelect,
    ageWrap: dom.ageWrap,
    genderWrap: dom.genderWrap,
    ageGenderRow: dom.ageGenderRow,
    unitWrap: dom.unitWrap,
    discoveryMethodWrap: dom.discoveryMethodWrap,
    extraRow: dom.extraGroupFieldsRow,
  });

  renderActivityPills(dom, commitFromActivity, appState.selectedSpeciesGroup, chosen.defaultPills || null);

  // Valgfrie antall-brytere fra innstillingene
  if (dom.countEstimatedRow) {
    dom.countEstimatedRow.style.display = 'flex';
  }
  if (dom.countUnknownRow) {
    dom.countUnknownRow.style.display = loadAllowUnknownCount() ? 'flex' : 'none';
  }

  // Last felles observasjonsliste (komplett på tvers av fugl, pattedyr og andre grupper)
  appState.observations.splice(0, appState.observations.length, ...loadObservations());
  // Arbeidsliste-overføring (delt mellom einingar): må initierast og gjenopnast FØR kartval blir handsama.
  oppdaterOverforingsknapper = initArbeidslisteOverforing({
    synligeFunn: () => appState.observations,
    listeEndret: () => {
      avsluttEtterregistrering();
      const loaded = loadObservations();
      appState.observations.splice(0, appState.observations.length, ...loaded);
      berikObservasjonerMedNynorsk();
      doRenderObservations();
      updateSectionStates(appState, dom);
    },
    varsle: showToast,
    sendingPagar: aoSendingPagar,
  });
  if (oppdaterOverforingsknapper?.gjenapningPaagaar) {
    await oppdaterOverforingsknapper.klar;
  }
  berikObservasjonerMedNynorsk();
  appState.currentPosition = loadLastKnownPosition();

  // Håndter retur fra kartet (/map.html)
  const ventendeGruppe = hentOgFjernVentendeKartvalg();
  const ventendeEdit = hentOgFjernVentendeEditKartvalg();
  const pendingSpeciesDraft = consumePendingSpeciesDraft();
  const selectedLocation = localStorage.getItem('selectedLocation');
  let gruppeKartvalg = null;
  let editKartvalg = null;
  let autoOpenSearch = false;
  if (selectedLocation) {
    const selectedLocationId = localStorage.getItem('selectedLocationId');
    const selectedLocationIsMine = localStorage.getItem('selectedLocationIsMine');
    const parsedId = selectedLocationId ? parseInt(selectedLocationId, 10) || selectedLocationId : null;
    if (ventendeEdit && appState.observations[ventendeEdit.index]) {
      editKartvalg = { ...ventendeEdit, placeName: selectedLocation, placeId: parsedId };
    } else if (ventendeGruppe && visitExists(appState.observations, ventendeGruppe.visitKey)) {
      gruppeKartvalg = { ...ventendeGruppe, sted: { navn: selectedLocation, id: parsedId } };
    } else if (selectedLocationIsMine === '1' || erIdEgenPrivat(parsedId) || !skalKunVisaPrivateLokalitetar()) {
      const erEgenPrivat = selectedLocationIsMine === '1' || erIdEgenPrivat(parsedId);
      let mapCoords = null;
      try {
        const rawCoords = localStorage.getItem('selectedLocationCoords');
        if (rawCoords) mapCoords = extractPrivateSiteCoords(JSON.parse(rawCoords), { defaultPrivate: erEgenPrivat });
      } catch (_) {}
      const coords = mapCoords || findPrivateSiteCoordsInState(selectedLocation, parsedId);
      const erPrivat = erEgenPrivat || Boolean(coords?.isPrivate);
      appState.currentPlaceName = selectedLocation;
      appState.currentPlaceId = parsedId;
      appState.currentPlaceCoords = coords
        ? { ...coords, isMine: erEgenPrivat, isPrivate: erPrivat, _placeName: selectedLocation.trim().toLowerCase(), _placeId: parsedId != null ? String(parsedId) : null }
        : null;
      appState.currentPlaceIsMine = erEgenPrivat;
      autoOpenSearch = true;
      saveCurrentPlace(selectedLocation, parsedId, coords, { isMine: erEgenPrivat, isPrivate: erPrivat });
      if (dom.placeInput) {
        dom.placeInput.value = selectedLocation;
        dom.placeInput.dataset.autofilled = 'true';
      }
      if (pendingSpeciesDraft && applyPendingSpeciesDraft(pendingSpeciesDraft, appState, dom)) {
        autoOpenSearch = false;
      }
    }
    localStorage.removeItem('selectedLocation');
    localStorage.removeItem('selectedLocationId');
    localStorage.removeItem('selectedLocationIsMine');
    localStorage.removeItem('selectedLocationCoords');
  } else if (ventendeEdit && appState.observations[ventendeEdit.index]) {
    editKartvalg = ventendeEdit;
  }
  if (!selectedLocation || gruppeKartvalg || editKartvalg) {
    // Behald vald lokalitet dersom fugl er med i fleirval eller lokaliteten er privat;
    // nullstill berre dersom ho er ålmenn (grøn) og berre private lokalitetar skal visast.
    const egneIder = hentEgnePrivateIder();
    const { place: lagretPrivat } = resolveCurrentPlaceForSpeciesGroup(
      skalKunVisaPrivateLokalitetar() ? appState.selectedSpeciesGroup : '8',
      egneIder
    );
    if (lagretPrivat) {
      const erEgen = isPrivatePlace(lagretPrivat, egneIder);
      const coords = lagretPrivat.coords || findPrivateSiteCoordsInState(lagretPrivat.placeName, lagretPrivat.placeId);
      const erPrivat = erEgen || Boolean(lagretPrivat.isPrivate || coords?.isPrivate);
      appState.currentPlaceName = lagretPrivat.placeName;
      appState.currentPlaceId = lagretPrivat.placeId;
      appState.currentPlaceCoords = coords
        ? { ...coords, isMine: erEgen, isPrivate: erPrivat, _placeName: lagretPrivat.placeName.trim().toLowerCase(), _placeId: lagretPrivat.placeId != null ? String(lagretPrivat.placeId) : null }
        : null;
      appState.currentPlaceIsMine = erEgen;
      if (dom.placeInput) {
        dom.placeInput.value = lagretPrivat.placeName;
        dom.placeInput.dataset.autofilled = 'true';
      }
    } else {
      appState.currentPlaceName = '';
      appState.currentPlaceId = null;
      appState.currentPlaceCoords = null;
      appState.currentPlaceIsMine = false;
      if (dom.placeInput) {
        dom.placeInput.value = '';
        dom.placeInput.dataset.autofilled = 'false';
      }
    }
  }

  oppdaterAoStatus();
  oppdaterAoMeldingBadge();
  oppdaterUtloptKartVarsel({ runCleanup: true });
  updateModeUI();
  updateNetworkModeUI();
  updateSubtaxaCheckboxState();
  oppdaterPrivatLokalitetVarsel();

  if (appState.currentPlaceName && (!skalKunVisaPrivateLokalitetar() || appState.currentPlaceIsMine)) {
    collapseLocation();
  }

  setupEventListeners();

  // Autocomplete for private lokalitetar (eller alle når fugl blir vald)
  if (dom.placeInput && !autocompleteCleanup) {
    autocompleteCleanup = initAutocomplete(
      dom.placeInput,
      (name, id, isMine) => {
        const dsLat = parseFloat(dom.placeInput.dataset.selectedLat);
        const dsLon = parseFloat(dom.placeInput.dataset.selectedLon);
        const dsSiteObj = Number.isFinite(dsLat) && Number.isFinite(dsLon)
          ? {
              lat: dsLat,
              lon: dsLon,
              isMine: Boolean(isMine),
              isPrivate: Boolean(isMine) || dom.placeInput.dataset.selectedIsPrivate === '1',
              isSuper: dom.placeInput.dataset.selectedIsSuper === '1',
            }
          : null;
        settValgtPrivatLokalitet(name, id, Boolean(isMine) || erIdEgenPrivat(id), dsSiteObj);
      },
      () => appState.currentPosition,
      () => appState.selectedSpeciesGroup
    );
  }

  // Opprett ny privat AO-lokalitet
  initCreateSite(
    dom.createSiteBtn,
    () => appState.currentPosition,
    (name, id) => {
      settValgtPrivatLokalitet(name, id, true);
      oppdaterPrivatLokalitetsDropdown();
    }
  );
  updateCreateSiteBtnVisibility(dom.createSiteBtn, appState.currentPosition);

  doRenderObservations();
  initFlyttFunn({
    listeEl: dom.obsListEl,
    observations: appState.observations,
    hentAktivPlass: () => ({ navn: appState.currentPlaceName, id: appState.currentPlaceId }),
    lagre: saveState,
    tegn: doRenderObservations,
    varsle: showToast,
    sendingPagar: aoSendingPagar,
  });
  updateSectionStates(appState, dom);
  oppdaterAoKoHint(dom);

  // Hent egne private lokaliteter og GPS i bakgrunnen
  oppdaterPrivatLokalitetsDropdown();

  // Aktiver tommelmodus (einaste layout)
  const urlParams = new URLSearchParams(window.location.search);
  const shouldOpenList = urlParams.get('open') === 'list';
  const feltApi = initFeltLayout(appState, dom, getCallbacks(), { autoOpenSearch: !shouldOpenList && autoOpenSearch });
  if (shouldOpenList) {
    const requestedTab = urlParams.get('tab');
    urlParams.delete('open');
    urlParams.delete('tab');
    const nextSearch = urlParams.toString();
    const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
    try { window.history.replaceState(null, '', nextUrl); } catch (_) {}
    feltApi?.openListSheet?.({ forceOpen: true, tab: requestedTab });
  }
  // Spør før avslutting ved tilbakeknapp på Android på rapporteringsbiletet.
  initAndroidExitConfirm();
  // Sjekk alltid på nytt om det ligg usende funn hjå AO kvar gong «Liste / Send» blir opna.
  document.addEventListener('felt:sheet-opened', (e) => {
    const kind = e?.detail?.kind;
    if (kind === 'list' || kind === 'send') {
      oppdaterAoKoHint(dom, { force: true });
    }
  });
  // Omvisinga opnar aldri av seg sjølv her (berre hovudsida), men «Start omvising» i Meny verkar.
  initOnboardingTour({ autoStart: false });

  if (!isOfflineMode()) {
    ensureAoPrivateSites()
      .then((ok) => {
        if (ok) {
          if (appState.currentPlaceId && erIdEgenPrivat(appState.currentPlaceId)) {
            appState.currentPlaceIsMine = true;
          }
          oppdaterPrivatLokalitetVarsel();
          oppdaterPrivatLokalitetsDropdown();
        }
      })
      .catch(() => {});
  }

  if (gruppeKartvalg) {
    apneGruppeRedigeringForBesok(gruppeKartvalg.visitKey, gruppeKartvalg);
  } else if (editKartvalg) {
    openEditModal(appState.observations, editKartvalg.index, () => {
      doRenderObservations();
      saveState();
    }, editKartvalg);
  }

  initTale({
    state: appState,
    dom,
    getSpeciesGroup: () => appState.selectedSpeciesGroup,
    getSpeciesGroups: () => getActiveSearchGroupIds(appState.selectedSpeciesGroup, appState.enabledSpeciesGroups),
    speciesGroupMeta: () => appState.groupMeta,
    visResultater: () => renderResults(appState, dom),
    oppdaterSkjema: () => updateSectionStates(appState, dom),
    lagreListe: saveState,
    visListe: doRenderObservations,
    registrerObservasjon: commitFromActivity,
    varsle: showToast,
    velgArt: (item, opts = {}) => {
      if (!item) return;
      if (opts?.preserveResults) {
        const idx = appState.activeIndex >= 0 ? appState.activeIndex : 0;
        chooseItem(idx, appState, dom, getCallbacks(), { preserveResults: true, item });
      } else {
        appState.currentResults = [item];
        appState.activeIndex = 0;
        chooseItem(0, appState, dom, getCallbacks());
      }
    },
    velgLokalitet: (site) => {
      if (!site || !site.name) return;
      appState.suppressAutoKbOnSiteSelect = true;
      try {
        settValgtPrivatLokalitet(site.name, site.id ?? null, site.isMine !== false, site);
      } finally {
        appState.suppressAutoKbOnSiteSelect = false;
      }
    },
    hentLokaliteter: async () => {
      const offlineSites = await getAllOfflineLocations().catch(() => []);
      return [
        ...(getCachedPrivateSites() || []),
        ...(appState.currentAoSites || []),
        ...(Array.isArray(offlineSites) ? offlineSites : []),
      ];
    },
  });

  setupFellesturBanner();
  logPageView();
}

const FELLESTUR_BANNER_MIN_KEY = 'fellestur_banner_minimized';

function lesFellesturBannerMinimert() {
  try { return localStorage.getItem(FELLESTUR_BANNER_MIN_KEY) === '1'; } catch { return false; }
}

function lagreFellesturBannerMinimert(minimert) {
  try {
    if (minimert) localStorage.setItem(FELLESTUR_BANNER_MIN_KEY, '1');
    else localStorage.removeItem(FELLESTUR_BANNER_MIN_KEY);
  } catch { /* ignorer */ }
}

function updateFellesturBanner() {
  const banner = document.getElementById('fellestur-banner');
  const miniBtn = document.getElementById('fellestur-mini-btn');
  const countEl = document.getElementById('fellestur-mini-count');
  const fellestur = hentAktivFellestur();
  const minimert = !!(fellestur && lesFellesturBannerMinimert());
  if (banner) {
    banner.style.display = fellestur ? 'flex' : 'none';
    banner.classList.toggle('is-minimized', minimert);
    if (fellestur) {
      const navn = fellestur.navn || fellestur.kode;
      const navnEl = document.getElementById('fellestur-banner-navn');
      if (navnEl) navnEl.textContent = navn;
      if (miniBtn) {
        const label = t('index.fellestur_banner.expand_title', { name: navn });
        miniBtn.setAttribute('aria-label', label);
        miniBtn.setAttribute('title', label);
        miniBtn.hidden = !minimert;
      }
    } else if (miniBtn) {
      miniBtn.hidden = true;
    }
    if (countEl) {
      const n = Array.isArray(appState.observations) ? appState.observations.length : 0;
      countEl.hidden = n <= 0;
      countEl.textContent = n > 99 ? '99+' : String(n);
    }
  }
}

function setupFellesturBanner() {
  const forlatBtn = document.getElementById('fellestur-forlat-btn');
  if (forlatBtn) {
    forlatBtn.addEventListener('click', async () => {
      const valg = await showChoiceDialog({
        id: 'fellestur-leave-report-dialog',
        title: t('index.fellestur_banner.leave_title'),
        message: t('index.fellestur_banner.leave_body'),
        choices: [
          { value: 'copy', label: t('index.fellestur_banner.copy_and_leave'), variant: 'primary' },
          { value: 'leave', label: t('index.fellestur_banner.leave_without_copy'), variant: 'danger' },
          { value: 'cancel', label: t('common.cancel'), variant: 'cancel' },
        ],
      });
      if (valg !== 'copy' && valg !== 'leave') return;
      if (valg === 'copy') {
        const turObs = lastSpeil();
        forlatFellestur();
        lukkInnhentetListe();
        const privatListe = loadObservations();
        turObs.forEach((obs) => {
          const { obsId, ...uten } = obs;
          privatListe.push(uten);
        });
        saveObservations(privatListe);
      } else {
        forlatFellestur();
      }
      lagreFellesturBannerMinimert(false);
      const loaded = loadObservations();
      appState.observations.splice(0, appState.observations.length, ...loaded);
      doRenderObservations();
      updateFellesturBanner();
    });
  }
  const minimerBtn = document.getElementById('fellestur-minimer-btn');
  if (minimerBtn) {
    minimerBtn.addEventListener('click', () => {
      lagreFellesturBannerMinimert(true);
      updateFellesturBanner();
    });
  }
  const miniBtn = document.getElementById('fellestur-mini-btn');
  if (miniBtn) {
    miniBtn.addEventListener('click', () => {
      lagreFellesturBannerMinimert(false);
      updateFellesturBanner();
    });
  }
  updateFellesturBanner();
}

document.addEventListener('DOMContentLoaded', init);
