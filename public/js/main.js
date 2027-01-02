/**
 * Hovudinngang for Kryss
 * Koordinerer alle modular og set opp event listeners
 */

// Eksisterende moduler
// Versjonert import: hasFreshPrivateSitesCache (v1.53.20) og ensureAoTokens
// (v1.53.38, brukt av hentLokaliteterForRadius) hentes herfra. Uten ?v= kan
// Cloudflare servere en cachet, gammel api.js i opptil 4 timer etter deploy —
// og en manglende navngitt eksport gir SyntaxError som stopper HELE main.js,
// ikke bare den ene funksjonen. Bump ved hver nye eksport vi blir avhengige
// av. Samme fallgruve som storage.js-importen under og map.js sin api.js-import.
import { logPageView, loadActivities, fetchAoSites, ensureAoPrivateSites, getCachedPrivateSites, getCachedBboxSites, preloadSpeciesGroupLists } from './api.js';
// Versjonert import: denne linjen har en HARD avhengighet til to navngitte
// eksporter (loadAoDirectAutoClear/saveAoDirectAutoClear) som ikke fantes i
// tiderligere versjoner av storage.js. Uten ?v= her kan Cloudflare servere en
// cachet, gammel storage.js (aldri hentet med noen versjonert URL noe annet
// sted) og gi en SyntaxError ved modul-lasting som stopper HELE main.js —
// altså hele appen, se samme fallgruve for map.js/location.js (v1.53.15) og
// sjekklisten i CLAUDE.md. Bump SAMTIDIG som index.html sin egen ?v=-tag for
// main.js, hver gang storage.js får en ny eksport main.js begynner å bruke.
import { loadObservations, saveObservations, loadAoSearchRadius, saveAoSearchRadius, loadLocationSortMode, saveLocationSortMode, loadAoDirectAutoClear, saveAoDirectAutoClear, saveLastKnownPosition, loadLastKnownPosition, saveCurrentPlace, loadCurrentPlace, clearCurrentPlace, isCurrentPlaceCleared, activityDisplayName, speciesDisplayName, isNynorsk, lesArbeidslisteForOverforing, loadAllowUnknownCount, leggTilMedobservatorer, loadActivityPills, saveActivityPills } from './storage.js';
import { setStatus, setLocationStatus, showToast, showOfflineNotAvailableDialog, showNoticeDialog, showConfirmDialog, showChoiceDialog, initAndroidExitConfirm, haversine, MODE_SPLASH_DURATION_MS } from './ui.js';
import { tilpassHeader } from './header-plass.js';
import { t, applyTranslations } from './i18n.js';
import { DEFAULT_MAP_CENTER, setAoSiteSuggestions, initLocation, openMap, openMapPage, updateCreateSiteBtnVisibility, initCreateSite, velgNaermesteLokalitet } from './location.js';
// Versjonert import: observations.js sitt eget innhold (ikke bare hvilke
// eksporter den har) endret seg vesentlig i dag (speciesDisplayName-bruk i
// ③-lista og slett-toasten). En stale cachet kopi av selve FILEN - ikke bare
// mangende eksport - er like reell en fallgruve: main.js sin import her har
// ALDRI vært versjonert, så en nettleser som besøkte siden tidligere i dag
// (før nynorsk-arbeidet) kan sitte igjen med gammel oppførsel i opptil 4
// timer, uten noen SyntaxError som varsler om det (funksjonene fantes jo
// allerede - bare med gammel logikk). Se species-search.js/
// observation-commit.js under for samme fiks, og docs/CLAUDE.md.
import { renderObservations } from './observations.js';
import { samleFunnPerLokalitet, samleKjenteLokaliteterForFunnKart, byggReturTilListeUrl } from './funn-kart.js';
import { getVisitTimeSpan, isVisitLocked, visitExists, findOpenVisitId } from './visits.js';
import { apneGruppeRedigering, lagreVentendeKartvalg, hentOgFjernVentendeKartvalg } from './gruppe-redigering.js';
import { initFlyttFunn } from './flytt-funn.js';
import { openEditModal, hentOgFjernVentendeEditKartvalg } from './edit-modal.js';

// Nye moduler
import {
  updateSectionStates,
  pulseSearchFieldAndFocus,
  syncPairGenderOption,
  bindLockedSpeciesSearchPrompt,
  showPickLocationFirstDialog,
  savePendingSpeciesDraft,
  consumePendingSpeciesDraft,
  applyPendingSpeciesDraft,
} from './form-state.js';
// Versjonert import: server.py legg på ?v= dynamisk, slik at endringar i
// species-search.js alltid slår gjennom utan gammal nettlesarcache.
import { fetchResults, renderResults, chooseItem, updateSubtaxaCheckboxState } from './species-search.js';
import { commitObservation, renderActivityPills } from './observation-commit.js';
import { handleExport, handleCopy, handleCopyAndOpen, handleCopyAo3, handleClear, handleDirectSend, oppdaterAoKoHint, aoSendingPagar, syncAo3PendingConfirmBanner, SEND_COUNTDOWN_MS }
  from './export-operations.js';
import { kobleAo2HjelpeKnapper } from './ao2-fields.js';
import { openShareDialog } from './share.js';
import { initAutocomplete } from './autocomplete.js';
import { hentAktivFellestur, forlatFellestur, erObsMedITur, settObsMedITur, rensEkskluderteForTur, hentEnkeltPrivatModus, settEnkeltPrivatModus } from './fellestur-client.js';
import { oppdaterSpeilFraServer, hentSpeilVersjon, lastSpeil, hentTurMedobservatorer } from './fellestur-sync.js';
import { aktivInnhentetListe, lukkInnhentetListe } from './arbeidsliste-lokal.js';
import { initArbeidslisteOverforing } from './arbeidsliste-overforing.js';
import {
  getNetworkMode,
  cycleNetworkMode,
  isOfflineMode,
  isHybridMode,
  getAllOfflineLocations,
  fetchLocationsWithNetworkMode,
  saveOpportunisticOfflineLocations,
  syncNetworkModeToServiceWorker,
  cleanupExpiredAreaTilesIfOnline,
  getExpiredOfflineAreas,
} from './offline-db.js';
import { hentAoMeldinger, totalAoMeldinger } from './ao-messages.js';
import { artsgruppeVisningsnavn, byttAktivArtsgruppe, fyllArtsgruppeSkjema, normaliserArtsgruppeLister } from './gruppe-skjema.js';
import { initArtsgruppeVelger } from './species-group-nav.js';
import { getActiveSearchGroupIds, shouldShowOnlyPrivateSites } from './species-group-prefs.js';
import { initModalTastatur } from './modal-tastatur.js';
import { initTale } from './tale.js';
import { initAoStatus } from './ao-status.js';
import { aktiveEmner } from './push-varsel.js';
import { initFeltLayout } from './felt-layout.js';
import { initOnboardingTour } from './onboarding-tour.js';
import { berikArterMedNynorsk } from './species_offline.js';

// ============================================================
// Applikasjonstilstand (fugl = '8'; andre artsgrupper lever i arter.html)
// ============================================================
const appState = {
  currentResults: [],
  activeIndex: -1,
  debounceTimer: null,
  selectedSpecies: null,
  selectedSpeciesGroup: '8',
  enabledSpeciesGroups: null,
  groupMeta: null,
  groupLists: null,
  searchPlaceholder: '',
  searchPulseTimeout: null,
  observations: [],
  currentPosition: null,
  currentPlaceName: '',
  currentPlaceId: null,
  // Satt når man hopper tilbake til et besøk med blyanten i ③. Da er nye
  // observasjoner etterregistreringer *inni* det besøket, og arver besøkets
  // klokkeslett i stedet for å få «nå». Nullstilles så snart plassen endres
  // på en hvilken som helst annen måte.
  etterregVisitKey: null,
  currentAoSites: [],
  unfilteredAoSites: [],
  // Siste ikke-tomme bbox-resultat FØR privat-cache-merge (rå input til
  // setAoSiteSuggestions/mergeAoSitesWithPrivateCache), pluss posisjon,
  // søkeradius og tidspunkt det ble hentet MED — brukt som fallback i
  // handlePositionUpdate() når en fersk henting kommer tom tilbake, slik at
  // offentlige lokaliteter som kun finnes via bbox ikke forsvinner ved en
  // forbigående AO-feil. Posisjon/radius/tidspunkt lagres for å unngå å vise
  // disse når de ikke lenger er relevante (brukeren har flyttet seg for
  // langt, endret søkeradius, eller det er gått for lang tid) — se
  // handlePositionUpdate for full begrunnelse.
  lastBboxSites: [],
  lastBboxPosition: null,
  lastBboxSizeMeters: null,
  lastBboxTs: 0,
  currentAoSizeMeters: 1000,
  locationSortMode: loadLocationSortMode(),
  _callbacks: null, // settes i init()
};

// Autocomplete cleanup-funksjon
let autocompleteCleanup = null;

// ============================================================
// DOM-elementreferanser
// ============================================================
const dom = {
  input: document.getElementById('search'),
  resultsEl: document.getElementById('results'),
  emptyMsgEl: document.getElementById('empty-msg'),
  rarityWarning: document.getElementById('rarity-warning'),
  rarityWarningHeader: document.getElementById('rarity-warning-header'),
  rarityWarningBody: document.getElementById('rarity-warning-body'),
  statusDot: document.getElementById('status-dot'),
  statusText: document.getElementById('status-text'),
  resultCount: document.getElementById('result-count'),
  countInput: document.getElementById('count'),
  activitySelect: document.getElementById('activity'),
  activitySubmitBtn: document.getElementById('activity-submit'),
  activityPillsEl: document.getElementById('activity-pills'),
  obsListEl: document.getElementById('obs-list'),
  obsListToolbar: document.getElementById('obs-list-toolbar'),
  showAllOnMapBtn: document.getElementById('show-all-on-map-btn'),
  exportBtn: document.getElementById('export-btn'),
  copyBtn: document.getElementById('copy-btn'),
  copyOpenBtn: document.getElementById('copy-open-btn'),
  copyAo3Btn: document.getElementById('copy-ao3-btn'),
  shareBtn: document.getElementById('share-btn'),
  clearBtn: document.getElementById('clear-btn'),
  aoDirectBtn: document.getElementById('ao-direct-btn'),
  aoDirectRow: document.getElementById('ao-direct-row'),
  aoDirectStatus: document.getElementById('ao-direct-status'),
  aoDirectAutoClear: document.getElementById('ao-direct-auto-clear'),
  aoKoHint: document.getElementById('ao-queue-hint'),
  fellesturSperreHint: document.getElementById('fellestur-sperre-hint'),
  locDot: document.getElementById('loc-dot'),
  locText: document.getElementById('loc-text'),
  locMapBtn: document.getElementById('loc-map-btn'),
  locBtn: document.getElementById('loc-btn'),
  placeInput: document.getElementById('place'),
  aoSitesEl: document.getElementById('ao-sites'),
  aoSitesDropdown: document.getElementById('ao-sites-dropdown'),
  privateSiteNotice: document.getElementById('private-site-notice'),
  aoSizeInput: document.getElementById('ao-size'),
  locSortStandardBtn: document.getElementById('loc-sort-standard'),
  locSortAvstandBtn: document.getElementById('loc-sort-avstand'),
  sectionLokasjon: document.querySelector('.section-main:nth-of-type(1)'),
  sectionObservasjon: document.querySelector('.section-main:nth-of-type(2)'),
  sectionAktivitet: document.querySelector('.row .activity-input-row'),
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
  countEstimatedCheckbox: document.getElementById('count-estimated'),
  countEstimatedRow: document.getElementById('count-estimated-row'),
  countUnknownCheckbox: document.getElementById('count-unknown'),
  countUnknownRow: document.getElementById('count-unknown-row'),
  extraUncertain: document.getElementById('extra-uncertain'),
  extraNotSpontaneous: document.getElementById('extra-not-spontaneous'),
  extraInteresting: document.getElementById('extra-interesting'),
  extraNotRefound: document.getElementById('extra-not-refound'),
  extraNotFound: document.getElementById('extra-not-found'),
  extraSecondhand: document.getElementById('extra-secondhand'),
  extraPrivateComment: document.getElementById('extra-private-comment'),
  extraComment: document.getElementById('extra-comment'),
  extraHideUntil: document.getElementById('extra-hide-until'),
  extraPhotoValue: document.getElementById('extra-photo-value'),
};

// ============================================================
// Callbacks-objekt (unngår sirkulære imports)
// ============================================================
const callbacks = {
  updateSectionStates: () => updateSectionStates(appState, dom),
  updateStatus: (mode, text, html) => setStatus(dom.statusDot, dom.statusText, mode, text, html),
  updateLocationStatus: (mode, text) => setLocationStatus(dom.locDot, dom.locText, mode, text),
  doRenderObservations,
  saveState,
  hentListeKontekst: () => {
    const innhentet = aktivInnhentetListe();
    return innhentet ? `innhentet:${innhentet.kopiId}`
      : hentAktivFellestur() ? `fellestur:${hentAktivFellestur().kode}` : 'privat';
  },
  sendingPagar: aoSendingPagar,
  lesLagretListe: lesArbeidslisteForOverforing,
  renderResults: () => renderResults(appState, dom),
  getSpeciesGroup: () => appState.selectedSpeciesGroup,
  getSpeciesGroups: () => getActiveSearchGroupIds(appState.selectedSpeciesGroup, appState.enabledSpeciesGroups),
  onSpeciesGroupSwitch: (newGroupId) => byttAktivArtsgruppe(newGroupId, appState, dom, {
    commitFn: commitFromActivity,
    updateSectionStates: () => updateSectionStates(appState, dom),
    afterSwitch: (_gid, meta) => {
      avvelgOffentligLokalitetVedIkkeFugl(meta);
      oppdaterLokalitetsforslagForGruppe();
      oppdaterPrivatLokalitetVarsel();
    },
  }),
  onSpeciesSelected: (_item, gid) => {
    if (String(gid || appState.selectedSpeciesGroup || '8').trim() !== '8') {
      avvelgOffentligLokalitetVedIkkeFugl(appState.groupMeta);
      oppdaterLokalitetsforslagForGruppe();
      oppdaterPrivatLokalitetVarsel();
    }
  },
  expandLocation: () => expandLocation(),
  selectLocation: (...args) => makeSetCurrentPlaceAndUpdate()(...args),
  doCommit: () => commitFromActivity(),
  showObservationsOnMap: (obsList, options) => handleShowAllOnMap(obsList, options),
};
appState._callbacks = callbacks;

// ============================================================
// Korte wrappere
// ============================================================
let oppdaterOverforingsknapper;
let feltApi = null;

function saveState() {
  const innhentet = aktivInnhentetListe();
  const lagret = saveObservations(appState.observations);
  if (innhentet && !lagret) showToast(t('main.save_failed'));
  if (innhentet && lagret && !aktivInnhentetListe()) {
    loadState();
    doRenderObservations();
  }
  oppdaterOverforingsknapper?.();
  return lagret;
}

/**
 * Forlat etterregistrerings-modus for et besøk. Kalles fra alle steder som
 * setter aktiv plass på annen måte enn blyanten — GPS-dropdown, autocomplete,
 * kartvalg og manuell skriving. Da er man ikke lenger i det gamle besøket.
 */
function handleOpenMapImmediately(options = {}) {
  const hasCurrentPos = (
    appState.currentPosition &&
    typeof appState.currentPosition.lat === 'number' &&
    typeof appState.currentPosition.lon === 'number' &&
    !appState.currentPosition.isFallback
  );

  let userPos;
  if (hasCurrentPos) {
    userPos = appState.currentPosition;
  } else {
    const lastKnown = loadLastKnownPosition();
    if (lastKnown && typeof lastKnown.lat === 'number' && typeof lastKnown.lon === 'number') {
      userPos = { ...lastKnown, isFallback: true, isLastKnown: true };
    } else {
      userPos = { ...DEFAULT_MAP_CENTER, isFallback: true };
    }
  }

  const mergedOptions = {
    ...(appState.miniMapView
      && typeof appState.miniMapView.lat === 'number'
      && typeof appState.miniMapView.lon === 'number'
      ? { initialView: { ...appState.miniMapView } }
      : {}),
    ...(skalKunVisaPrivateLokalitetar() ? { hideOthersPrivate: true } : {}),
    ...(options || {}),
  };

  savePendingSpeciesDraft(appState, dom);
  openMapPage(userPos, appState.currentAoSites || [], appState.currentAoSizeMeters || 1000, appState.selectedSpeciesGroup, '/', mergedOptions);
}

/**
 * Lokaliteten som er vald i hovudskjemaet, når posisjonen er kjend (t.d. frå
 * søkelista). Kartet opnar då på denne i staden for på GPS.
 */
function valgtLokalitetMedPosisjon() {
  if (!appState.currentPlaceName) return null;
  const trimmed = appState.currentPlaceName.trim();
  const c = appState.currentPlaceCoords;
  if (c && Number.isFinite(Number(c.lat)) && Number.isFinite(Number(c.lon))) {
    return { lat: Number(c.lat), lon: Number(c.lon) };
  }
  const lagret = loadCurrentPlace();
  if (lagret && lagret.placeName === trimmed && lagret.coords
      && Number.isFinite(Number(lagret.coords.lat)) && Number.isFinite(Number(lagret.coords.lon))) {
    return { lat: Number(lagret.coords.lat), lon: Number(lagret.coords.lon) };
  }
  return null;
}

/**
 * Åpner kartet i oversiktsmodus med en tallsirkel per lokalitet som har funn.
 */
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

  const returnTo = (options && typeof options.returnTo === 'string' && options.returnTo.startsWith('/') && !options.returnTo.startsWith('//'))
    ? options.returnTo
    : byggReturTilListeUrl();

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
      consumePendingSpeciesDraft();
      lagreVentendeKartvalg(nyttUtkast);
      handleOpenMapImmediately();
    },
    etterLagring: ({ nyVisitKey, sted }) => {
      if (sted && (erEtterreg || erApentBesokHer)) {
        const preservedCoords = findSiteCoordsInState(sted.navn, sted.id ?? null)
          || ((appState.currentPlaceName || '').trim().toLowerCase() === String(sted.navn || '').trim().toLowerCase()
            ? appState.currentPlaceCoords
            : null);
        const erEgenPrivat = Boolean(preservedCoords?.isMine) || erIdEgenPrivat(sted.id ?? null);
        const erPrivat = erEgenPrivat || Boolean(preservedCoords?.isPrivate);
        appState.currentPlaceName = sted.navn;
        appState.currentPlaceId = sted.id ?? null;
        if (preservedCoords) appState.currentPlaceCoords = preservedCoords;
        saveCurrentPlace(sted.navn, appState.currentPlaceId, preservedCoords, {
          isMine: erEgenPrivat,
          isPrivate: erPrivat,
        });
        if (dom.placeInput) {
          dom.placeInput.value = sted.navn;
          dom.placeInput.dataset.autofilled = 'true';
        }
        const pinnedName = document.getElementById('loc-pinned-name');
        if (pinnedName) pinnedName.textContent = sted.navn;
      }
      if (erEtterreg) appState.etterregVisitKey = nyVisitKey;
      doRenderObservations();
    },
  });
}

function avsluttEtterregistrering() {
  if (!appState.etterregVisitKey) return;
  appState.etterregVisitKey = null;
  oppdaterEtterregMerke();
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

function loadState() {
  const loaded = loadObservations();
  appState.observations.splice(0, appState.observations.length);
  loaded.forEach(o => appState.observations.push(o));
  berikObservasjonerMedNynorsk();

  if (!isCurrentPlaceCleared()) {
    const last = appState.observations[appState.observations.length - 1];
    if (last && last.placeName) {
      appState.currentPlaceName = last.placeName;
      appState.currentPlaceId = last.placeId || null;
      if (dom.placeInput) {
        dom.placeInput.value = appState.currentPlaceName;
        dom.placeInput.dataset.autofilled = 'false';
      }
    }
  }
}

function doRenderObservations() {
  const buttons = {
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
  const aktivTur = hentAktivFellestur();
  const obsOpts = aktivTur ? {
    showIncludeCheckbox: true,
    isIncluded: (o) => erObsMedITur(aktivTur.kode, o?.obsId),
    onToggleInclude: (o, med) => settObsMedITur(aktivTur.kode, o?.obsId, med),
  } : {};
  renderObservations(appState.observations, dom.obsListEl, buttons, saveState, obsOpts);
  // renderObservations() aktiverer knappene rent basert på antall — overstyr
  // dem tilbake til sperret om en fellestur er aktiv (se
  // oppdaterInnsendingssperreForFellestur()).
  oppdaterInnsendingssperreForFellestur(!!aktivTur);
  // Lista kan ha endret besøket vi etterregistrerer i (låst, tømt, nye tider)
  oppdaterEtterregMerke();
  oppdaterListeTeller();
  updateFellesturMiniCount();
  oppdaterSendTomHint();
  oppdaterOverforingsknapper?.();
  syncAo3PendingConfirmBanner(appState.observations, dom, { ...callbacks, showToast });
}

/**
 * ④ Send inn sto med tre grå knapper og ingen forklaring når lista var tom —
 * ③ har en tomtilstandstekst, ④ hadde ingen. Skjules når en fellestur er
 * aktiv: da eier fellestur-sperren allerede forklaringen i den seksjonen, og
 * to hint over hverandre er verre enn ett.
 */
function oppdaterSendTomHint() {
  const el = document.getElementById('send-empty-hint');
  if (!el) return;
  const tom = appState.observations.length === 0;
  el.style.display = (tom && !hentAktivFellestur()) ? 'block' : 'none';
}

/**
 * Teller i ③-overskrifta. ② heter «Registrer art» og ③ «Lista di» — tidligere
 * het de «Observasjon» og «Observasjoner», som skiller seg med én bokstav og
 * står rett over hverandre så snart ① er kollapset til den festede linja.
 * Telleren gjør i tillegg at man ser hvor mye som ligger usendt uten å scrolle.
 */
function oppdaterListeTeller() {
  const el = document.getElementById('obs-list-count');
  if (!el) return;
  const n = appState.observations.length;
  el.textContent = n ? ` (${n})` : '';
}

/**
 * Tegn innloggingsbadgen i headeren. Skal ALDRI ende som en tom sirkel:
 * innlogget → initialer, ellers (også ved ukjent/ugyldig tilstand) → «Logg inn».
 */
function renderAoStatusBadge(statusDot, username, hasCredentials) {
  if (!statusDot) return;
  // Array.from (ikke .slice) for å dele opp i Unicode-tegn, ikke UTF-16-enheter —
  // kutter aldri et surrogatpar i to.
  const initials = hasCredentials
    ? Array.from(username).slice(0, 2).join('').trim().toUpperCase()
    : '';
  const loggedIn = Boolean(initials);
  statusDot.classList.toggle('online', loggedIn);
  if (loggedIn) {
    statusDot.textContent = initials;
    statusDot.title = t('main.ao_badge.logged_in_title', { navn: username });
    statusDot.setAttribute('aria-label', t('main.ao_badge.logged_in_aria', { navn: username }));
  } else {
    // Rødt leses som «noe er galt» — men å ikke være innlogget er appens
    // helt normale starttilstand. Tekst i stedet for farge fjerner tvetydigheten.
    statusDot.textContent = 'Logg inn';
    statusDot.title = t('main.ao_badge.logged_out_title');
    statusDot.setAttribute('aria-label', t('main.ao_badge.logged_out_aria'));
  }
}

let aoVisningsBrukernavn = null;

function renderAoDirectVisibility() {
  // Badgen oppdateres FØR noen tidlige returer, slik at den aldri blir stående tom
  // selv om resten av innloggingsraden ikke finnes på siden.
  let username = '';
  let hasCredentials = false;
  try {
    username = (localStorage.getItem('ao_username') || '').trim();
    const tokens = JSON.parse(localStorage.getItem('ao_tokens') || '{}');
    hasCredentials = Boolean(
      username && tokens && (
        (tokens.loginToken && tokens.authCookie)
        || (tokens.ao3Cookies && tokens.ao3UserId)
      )
    );
  } catch {
    // localStorage utilgjengelig → behandles som ikke innlogget
  }
  renderAoStatusBadge(document.getElementById('ao-status-dot'), username, hasCredentials);
  if (dom.aoDirectRow) dom.aoDirectRow.style.display = hasCredentials ? 'block' : 'none';
  if (!hasCredentials || username !== aoVisningsBrukernavn) {
    // Tellere fra forrige konto skal ikke bli stående ved utlogging/kontobytte.
    if (dom.aoKoHint) dom.aoKoHint.style.display = 'none';
    const mailLink = document.getElementById('ao-mail-link');
    if (mailLink) mailLink.style.display = 'none';
  }
  aoVisningsBrukernavn = username;
  // Uten innlogging: vis CTA så nye brukere ser at direkte publisering finnes
  const loginCta = document.getElementById('ao-login-cta');
  if (loginCta) loginCta.style.display = hasCredentials ? 'none' : 'flex';
  return hasCredentials;
}

function updateAoDirectVisibility() {
  const hasCredentials = renderAoDirectVisibility();
  // Disse oppslagene kan bruke nettverket. Lokal visning ved kontobytte eller
  // gjenopptakelse av en fane skal ikke utløse dem.
  oppdaterAoMeldingBadge();
  if (dom.aoDirectRow && hasCredentials) oppdaterAoKoHint(dom);
}

/**
 * Viser et hint i toppmenyen («✉️» + telleboble) når AO har uleste
 * innboks-meldinger eller driftsvarsler — se docs/ao-meldinger.md. Rent
 * opplysende og best-effort: ingen tokens eller et feilende AO-kall skjuler
 * bare ikonet igjen, viser aldri en feilmelding.
 */
async function oppdaterAoMeldingBadge() {
  const link = document.getElementById('ao-mail-link');
  const badge = document.getElementById('ao-mail-badge-count');
  if (!link || !badge) return;
  // Som kø-hintet (oppdaterAoKoHint): ingen bakgrunnskall mot nettverket i
  // streng Offline-modus. Ikonet blir stående i tilstanden det allerede hadde.
  if (isOfflineMode()) return;
  const data = await hentAoMeldinger();
  const total = totalAoMeldinger(data);
  if (total <= 0) {
    link.style.display = 'none';
    return;
  }
  badge.textContent = total > 99 ? '99+' : String(total);
  const label = t('main.ao_mail.aria_label', { n: total });
  link.setAttribute('aria-label', label);
  link.title = label;
  link.style.display = 'flex';
}

const EXPIRED_MAP_ALERT_DISMISS_KEY = 'kryss_expired_map_alert_dismissed';

function oppdaterHeaderPlass() {
  const appHeader = document.querySelector('.app-header');
  if (appHeader) tilpassHeader(appHeader);
}

/**
 * Sjekkar om nokon nedlasta offline-kart har passert 180-dagars TTL når me er
 * på nett. Ryddar berre utløpte kartfliser når eininga er online (aldri i felt
 * offline, og rører aldri sjølve området eller AO-lokalitetane i IndexedDB).
 */
async function oppdaterUtloptKartVarsel({ runCleanup = false } = {}) {
  const wrap = document.getElementById('offline-expired-alert');
  const link = document.getElementById('offline-expired-link');
  const badge = document.getElementById('offline-expired-badge');
  const dismissBtn = document.getElementById('offline-expired-dismiss');
  if (!wrap || !link || !badge) return;

  const setHidden = (nextHidden) => {
    const changed = wrap.hidden !== nextHidden;
    wrap.hidden = nextHidden;
    if (changed) oppdaterHeaderPlass();
  };

  if (dismissBtn && !dismissBtn.dataset.bound) {
    dismissBtn.dataset.bound = '1';
    dismissBtn.addEventListener('click', () => {
      try { sessionStorage.setItem(EXPIRED_MAP_ALERT_DISMISS_KEY, '1'); } catch (_) {}
      setHidden(true);
    });
  }

  const isOnline = !isOfflineMode() && (typeof navigator === 'undefined' || navigator.onLine !== false);
  if (!isOnline) {
    setHidden(true);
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
      setHidden(true);
      return;
    }
    const count = expired.length;
    badge.textContent = count > 9 ? '9+' : String(count);
    const label = count === 1
      ? t('header.expired_maps_one_aria')
      : t('header.expired_maps_aria', { n: count });
    link.setAttribute('aria-label', label);
    link.title = label;
    setHidden(false);
  } catch (_) {
    setHidden(true);
  }
}

function commitFromActivity() {
  const place = (dom.placeInput && dom.placeInput.value.trim()) || (appState.currentPlaceName || '').trim();
  if (!place) {
    showPickLocationFirstDialog();
    return;
  }
  const gid = String(appState.selectedSpeciesGroup || '8').trim();
  if (gid !== '8' && !erValgtLokalitetEgenPrivat()) {
    if (!avvelgOffentligLokalitetVedIkkeFugl(appState.groupMeta)) {
      expandLocation();
      oppdaterPrivatLokalitetVarsel();
      const nn = isNynorsk();
      const gruppeNavn = artsgruppeVisningsnavn(appState.groupMeta, nn);
      showToast(t('species_group.private_only_notice', { name: gruppeNavn }), {
        raw: true,
        borderColor: '#f59e0b',
        duration: 3500,
      });
    }
    return;
  }
  commitObservation(appState, dom, callbacks);
}

// ============================================================
// Fellestur-banner (vises når en fellestur er aktiv på denne enheten)
// ============================================================
// Ferskeste avsluttet-varsel fra serveren (satt av fellestur.js sin
// sendTilArbeidsliste() når noen henter loggen inn og forlater) — kun i
// minnet, oppdateres av hver vellykkede poll. Rent informasjonsvarsel: vi
// stopper aldri registrering pga. dette, vi bare advarer mot dobbeltsending.
let fellesturAvsluttetAv = null;
let fellesturAvsluttetTs = null;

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

function updateFellesturMiniCount() {
  const countEl = document.getElementById('fellestur-mini-count');
  if (!countEl) return;
  const n = Array.isArray(appState.observations) ? appState.observations.length : 0;
  countEl.hidden = n <= 0;
  countEl.textContent = n > 99 ? '99+' : String(n);
}

function updateFellesturBanner() {
  const banner = document.getElementById('fellestur-banner');
  const varselEl = document.getElementById('fellestur-avsluttet-varsel');
  const miniBtn = document.getElementById('fellestur-mini-btn');
  const fellestur = hentAktivFellestur();
  const avsluttet = !!(fellestur && fellesturAvsluttetAv);
  const minimert = !!(fellestur && lesFellesturBannerMinimert());
  if (banner) {
    banner.style.display = fellestur ? 'flex' : 'none';
    banner.classList.toggle('is-ended', avsluttet);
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
    updateFellesturMiniCount();
  }
  if (varselEl) {
    if (avsluttet) {
      varselEl.innerHTML = `🛑 <strong>Turen er avsluttet:</strong> ${tekst(fellesturAvsluttetAv)} har hentet loggen
        inn i sin lokale liste og sender den til AO. <strong>Ikke registrer flere funn eller send selv</strong> —
        si fra til ${tekst(fellesturAvsluttetAv)} hvis noe mangler.`;
      varselEl.style.display = 'block';
      varselEl.style.fontSize = '1em';
    } else {
      varselEl.style.display = 'none';
    }
  }
  const fellesturNavBtn = document.querySelector('[data-felt-nav="fellestur"]');
  if (fellesturNavBtn) {
    fellesturNavBtn.classList.toggle('is-fellestur-active', !!fellestur);
    fellesturNavBtn.classList.toggle('is-fellestur-ended', avsluttet);
  }
  const soloBar = document.getElementById('fellestur-solo-bar');
  if (soloBar) {
    soloBar.hidden = !(fellestur && hentEnkeltPrivatModus());
  }
  const soloBtn = document.getElementById('fellestur-solo-btn');
  if (soloBtn) {
    soloBtn.hidden = !(fellestur && !hentEnkeltPrivatModus());
  }
  oppdaterInnsendingssperreForFellestur(!!fellestur);
}

function tekst(v) {
  const el = document.createElement('span');
  el.textContent = v == null ? '' : String(v);
  return el.innerHTML;
}

/**
 * Publiser/kopier-til-AO/del/tøm på hovedsiden virker på nøyaktig samme
 * liste som fellestur-loggen mens en fellestur er aktiv (samme
 * loadObservations()/saveObservations()-bryter, se storage.js). Uten denne
 * sperren kan HVEM SOM HELST i gruppa trykke «Publiser til AO» og siden
 * bekrefte «tøm lista» — og dermed sende og slette DEN DELTE loggen for
 * alle, ikke bare sin egen kopi. Innsending skal alltid gå via den dedikerte
 * «Send inn listen og avslutt fellestur»-flyten på fellestur.html, som
 * gjør riktig opprydding (kronologi, visitId, medobservatør-kreditering) og
 * varsler resten av gruppa (se oppdaterAvsluttetVarsel() i fellestur.js).
 */
function oppdaterInnsendingssperreForFellestur(aktiv) {
  [dom.aoDirectBtn, dom.copyOpenBtn, dom.copyAo3Btn, dom.shareBtn, dom.clearBtn].forEach((btn) => {
    if (!btn) return;
    btn.disabled = aktiv || !appState.observations.length;
    btn.title = aktiv ? 'Deaktivert under fellestur — bruk 👥 Fellestur-siden for å hente inn og sende til AO' : '';
  });
  if (dom.fellesturSperreHint) dom.fellesturSperreHint.style.display = aktiv ? 'block' : 'none';
  // Fellestur-sperren og tom-hinten deler plass i ④ og utelukker hverandre.
  oppdaterSendTomHint();
}

/**
 * Kopier fellestur-speilet inn i den private arbeidslista og forlat turen på
 * denne enheten. Trygg exit også om turen skulle være utløpt eller slettet
 * på serveren, siden vi bare leser det lokale speilet.
 */
function kopierFellesturSpeilTilPrivatListeOgForlat() {
  const aktiv = hentAktivFellestur();
  const kode = aktiv?.kode || null;
  const turMedobs = hentTurMedobservatorer();
  // Alle funn blir tekne med til eiga liste; funn brukaren tok vekk haka frå
  // blir merkte med excludeReporter: true så berre medobservatørane blir sende.
  const turObs = lastSpeil().map((o) => ({
    obs: o,
    erMed: erObsMedITur(kode, o?.obsId),
  }));
  rensEkskluderteForTur(kode);
  forlatFellestur(); // frå no av rutar loadObservations/saveObservations til den private lista
  lukkInnhentetListe();
  const privatListe = loadObservations();
  turObs.forEach(({ obs, erMed }) => {
    const { obsId, ...uten } = obs;
    const ny = {
      ...uten,
      coObservers: leggTilMedobservatorer(uten.coObservers, turMedobs),
    };
    if (!erMed) {
      ny.excludeReporter = true;
    } else {
      delete ny.excludeReporter;
    }
    privatListe.push(ny);
  });
  saveObservations(privatListe);
}

/**
 * Forlat fellesturen på denne enheten. Spør først om den delte lista skal
 * kopieres inn i den private arbeidslista, forlates uten kopi, eller avbrytes.
 */
async function forlatFellesturMedValg() {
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
    kopierFellesturSpeilTilPrivatListeOgForlat();
  } else {
    forlatFellestur();
  }

  lagreFellesturBannerMinimert(false);
  fellesturAvsluttetAv = null;
  fellesturAvsluttetTs = null;
  stopFellesturPolling();
  loadState();
  doRenderObservations();
  updateFellesturBanner();
}

function setupFellesturBanner() {
  const forlatBtn = document.getElementById('fellestur-forlat-btn');
  if (forlatBtn) {
    forlatBtn.addEventListener('click', forlatFellesturMedValg);
  }
  const minimerBtn = document.getElementById('fellestur-minimer-btn');
  if (minimerBtn) {
    minimerBtn.addEventListener('click', () => {
      lagreFellesturBannerMinimert(true);
      updateFellesturBanner();
    });
  }
  const bannerEl = document.getElementById('fellestur-banner');
  if (bannerEl) {
    bannerEl.addEventListener('click', (e) => {
      if (!bannerEl.classList.contains('is-minimized')) return;
      if (e.target.closest('button, a')) return;
      lagreFellesturBannerMinimert(false);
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
  const soloBtn = document.getElementById('fellestur-solo-btn');
  if (soloBtn) {
    soloBtn.addEventListener('click', () => {
      settEnkeltPrivatModus(true);
      feltApi?.closeSheet?.();
      updateFellesturBanner();
      dom.input?.focus?.();
    });
  }
  const soloCancelBtn = document.getElementById('fellestur-solo-cancel-btn');
  if (soloCancelBtn) {
    soloCancelBtn.addEventListener('click', () => {
      settEnkeltPrivatModus(false);
      updateFellesturBanner();
    });
  }
  document.addEventListener('fellestur:enkelt-privat-endret', () => {
    updateFellesturBanner();
  });
  updateFellesturBanner();
  startFellesturPollingHvisAktiv();
}

// ============================================================
// Fellestur-polling: så lenge en fellestur er aktiv, hent den delte lista
// jevnlig og speil den inn i appState.observations — andre deltakeres
// registreringer dukker da opp i den vanlige ③-lista, uten noe eget panel.
// ============================================================
const FELLESTUR_POLL_MS = 12000;
let fellesturPollHandle = null;

async function pollFellestur() {
  const fellestur = hentAktivFellestur();
  if (!fellestur || aktivInnhentetListe()) return;

  // Tas før GET-en sendes: brukes til å oppdage at speilet ble skrevet til
  // (f.eks. en synk som fullførte) mens denne pollen var underveis — svaret
  // kan da være eldre enn det vi allerede har fått inn lokalt. Uten dette
  // kunne en treg poll som startet før en nyregistrert observasjon ble lagt
  // til, men svarte etterpå, overskrive og fjerne den igjen.
  const versjonVedStart = hentSpeilVersjon();

  let r;
  try {
    r = await fetch(`/api/fellestur?kode=${encodeURIComponent(fellestur.kode)}`);
  } catch (_) {
    return; // nettverksfeil — prøv igjen neste runde
  }

  if (aktivInnhentetListe() || hentAktivFellestur()?.kode !== fellestur.kode) return;

  if (r.status === 404) {
    // Turen er borte server-side (utløpt/slettet), men enheten sto fortsatt i
    // fellestur-modus — uten opprydding ville loadObservations()/
    // saveObservations() blitt værende låst til det døde speilet på ubestemt
    // tid (se storage.js), og nye registreringer ville stille sluttet å synke
    // uten at brukeren fikk noen tydelig vei ut. Reddes automatisk inn i den
    // private lista i stedet, samme trygge vei som «Forlat» bruker.
    kopierFellesturSpeilTilPrivatListeOgForlat();
    fellesturAvsluttetAv = null;
    fellesturAvsluttetTs = null;
    stopFellesturPolling();
    loadState();
    doRenderObservations();
    updateFellesturBanner();
    showToast(t('main.fellestur_expired'), { raw: true, borderColor: '#f59e0b', duration: 4500 });
    return;
  }
  if (!r.ok) return;

  const data = await r.json().catch(() => null);
  if (!data?.ok || aktivInnhentetListe() || hentAktivFellestur()?.kode !== fellestur.kode) return;

  if (data.avsluttetAv !== fellesturAvsluttetAv) {
    const erNyttAvsluttetVarsel = !fellesturAvsluttetAv && !!data.avsluttetAv;
    fellesturAvsluttetAv = data.avsluttetAv || null;
    fellesturAvsluttetTs = data.avsluttetTs || null;
    // Utvid banneret automatisk når nokon avsluttar turen så varselet blir sett.
    if (erNyttAvsluttetVarsel) lagreFellesturBannerMinimert(false);
    updateFellesturBanner();
    // Banneret alene er lett å overse midt i registrering — et engangsvarsel
    // midt på skjermen første gang dette oppdages, i tillegg til at banneret
    // forblir rødt resten av økta (se updateFellesturBanner()).
    if (erNyttAvsluttetVarsel) {
      showToast(t('main.fellestur_finished_banner', { name: fellesturAvsluttetAv }),
        { raw: true, borderColor: '#ef4444', duration: 6000 });
    }
  }

  const flettet = oppdaterSpeilFraServer(data, versjonVedStart);
  if (JSON.stringify(flettet) !== JSON.stringify(appState.observations)) {
    appState.observations.splice(0, appState.observations.length, ...flettet);
    doRenderObservations();
    updateFellesturMiniCount();
    document.dispatchEvent(new CustomEvent('fellestur:liste-oppdatert'));
    berikObservasjonerMedNynorsk();
  }
}

function startFellesturPollingHvisAktiv() {
  if (!hentAktivFellestur()) return;
  stopFellesturPolling();
  pollFellestur(); // umiddelbar første runde — lista skal være fersk med en gang
  fellesturPollHandle = setInterval(() => {
    if (document.hidden) return;
    pollFellestur();
  }, FELLESTUR_POLL_MS);
}

function stopFellesturPolling() {
  if (fellesturPollHandle) {
    clearInterval(fellesturPollHandle);
    fellesturPollHandle = null;
  }
}

// ============================================================
// Radius-formattering (500 m – 3 km)
// ============================================================
function formatRadius(meters) {
  if (meters < 1000) return `${Math.round(meters)} m`;
  const km = meters / 1000;
  const str = Number.isInteger(km) ? String(km) : km.toFixed(1).replace('.', ',');
  return `${str} km`;
}

// ============================================================
// Kollaps/utvid ① Lokasjon (kompakt linje når plass er valgt, ikke sticky)
// ============================================================
function collapseLocation() {
  const name = (dom.placeInput && dom.placeInput.value.trim()) || (appState.currentPlaceName || '').trim();
  if (!name) return; // Kollaps aldri uten en valgt plass
  const locPinned = document.getElementById('loc-pinned');
  const locPinnedName = document.getElementById('loc-pinned-name');
  const sectionLokasjon = document.querySelector('.section-lokasjon');
  const isPrivate = Boolean(appState.currentPlaceCoords?.isPrivate);
  if (locPinnedName) {
    locPinnedName.textContent = isPrivate && !/\(Privat\)\s*$/i.test(name) ? `${name} (Privat)` : name;
  }
  if (locPinned) {
    locPinned.style.display = 'flex';
    // Alltid 'is-released' slik at lokasjonslinja aldri henger sticky over toppen
    locPinned.classList.add('is-released');
  }
  if (sectionLokasjon) sectionLokasjon.style.display = 'none';
}

/** Besøkets tidsspenn som «17:09–17:18», eller «17:09» hvis det er ett punkt. */
function visittid(span) {
  if (!span) return '';
  const fra = klokke(span.fra);
  const til = span.til ? klokke(span.til) : '';
  return til && til !== fra ? `${fra}–${til}` : fra;
}

function klokke(iso) {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * Merket i den festede lokasjonslinja som viser at nye observasjoner går inn
 * i et tidligere besøk, og hvilket klokkeslett de får. Uten dette ville tida
 * bli satt stille i bakgrunnen — brukeren skal se hva som skjer.
 */
function oppdaterEtterregMerke() {
  const merke = document.getElementById('loc-pinned-visit');
  if (!merke) return;

  // Besøket kan ha blitt tømt (slettede obser, «tøm lista») siden ↩ ble
  // trykket. Da finnes det ikke lenger å gå tilbake til. Et *låst* besøk
  // beholdes derimot — ↩ er nettopp et eksplisitt valg om å gå inn i det.
  if (appState.etterregVisitKey
      && !visitExists(appState.observations, appState.etterregVisitKey)) {
    appState.etterregVisitKey = null;
  }

  const span = appState.etterregVisitKey
    ? getVisitTimeSpan(appState.observations, appState.etterregVisitKey)
    : null;

  if (!span) {
    merke.style.display = 'none';
    merke.textContent = '';
    return;
  }

  // Nye arter arver besøkets tidsspenn. Merket viser akkurat de klokkeslettene,
  // så tida aldri settes i det skjulte.
  const laast = isVisitLocked(appState.observations, appState.etterregVisitKey);
  merke.textContent = `${laast ? '🔒 ' : ''}↩ ${visittid(span)}`;
  merke.title = laast
    ? 'Avsluttet besøk. Nye arter legges likevel inn her, med besøkets klokkeslett.'
    : 'Nye arter legges inn i dette besøket og får dette klokkeslettet';
  merke.style.display = '';
}

function erIkkeFuglAktiv() {
  return String(appState.selectedSpeciesGroup || '8').trim() !== '8';
}

function skalKunVisaPrivateLokalitetar() {
  return shouldShowOnlyPrivateSites(appState.selectedSpeciesGroup || '8', appState.enabledSpeciesGroups);
}

function erValgtLokalitetEgenPrivat() {
  const name = (appState.currentPlaceName || dom.placeInput?.value || '').trim();
  if (!name) return false;
  if (erIdEgenPrivat(appState.currentPlaceId)) return true;
  if (appState.currentPlaceCoords?.isMine) return true;
  const saved = loadCurrentPlace();
  if (
    saved
    && saved.isMine === true
    && ((appState.currentPlaceId != null && saved.placeId != null && String(saved.placeId) === String(appState.currentPlaceId))
      || (!appState.currentPlaceId && saved.placeName && saved.placeName.trim().toLowerCase() === name.toLowerCase()))
  ) {
    return true;
  }
  const targetLower = name.toLowerCase();
  if (appState.currentPlaceId == null && getCachedPrivateSites().some((s) => s && typeof s.name === 'string' && s.name.trim().toLowerCase() === targetLower)) {
    return true;
  }
  return false;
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
  dom.privateSiteNotice.style.display = erValgtLokalitetEgenPrivat() ? 'none' : 'block';
}

function oppdaterLokalitetsforslagForGruppe() {
  if (!dom.placeInput) return;
  const baseSites = hentUfiltrerteLokaliteter();
  const onlyMine = skalKunVisaPrivateLokalitetar();
  if (!baseSites.length && !onlyMine) return;
  const vis = !erEtterregistreringsmodus();
  appState.currentAoSites = setAoSiteSuggestions(
    baseSites,
    appState.currentPosition,
    vis ? dom.aoSitesDropdown : null,
    dom.aoSitesEl,
    dom.placeInput,
    makeSetCurrentPlaceAndUpdate(),
    appState.currentAoSizeMeters,
    appState.locationSortMode,
    onlyMine
  );
  updateLocationTuningVisibility();
}

function avvelgOffentligLokalitetVedIkkeFugl(meta = appState.groupMeta) {
  if (!erIkkeFuglAktiv()) return false;
  const valgtNavn = (appState.currentPlaceName || dom.placeInput?.value || '').trim();
  if (!valgtNavn || erValgtLokalitetEgenPrivat()) return false;

  if (appState.selectedSpecies) {
    appState._preserveSpeciesWithoutLocation = true;
  }
  avsluttEtterregistrering();
  appState.currentPlaceName = '';
  appState.currentPlaceId = null;
  appState.currentPlaceCoords = null;
  clearCurrentPlace();
  if (dom.placeInput) {
    dom.placeInput.value = '';
    dom.placeInput.dataset.autofilled = 'false';
  }
  oppdaterLokalitetsforslagForGruppe();
  expandLocation();
  oppdaterPrivatLokalitetVarsel();
  updateSectionStates(appState, dom);
  document.dispatchEvent(new CustomEvent('lokalitet:valgt'));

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

function handlePrivateSitesUpdatedInLocation() {
  if (!dom.placeInput) return;
  const vis = !erEtterregistreringsmodus();
  appState.currentAoSites = setAoSiteSuggestions(
    hentUfiltrerteLokaliteter(),
    appState.currentPosition,
    vis ? dom.aoSitesDropdown : null,
    dom.aoSitesEl,
    dom.placeInput,
    makeSetCurrentPlaceAndUpdate(),
    appState.currentAoSizeMeters,
    appState.locationSortMode,
    skalKunVisaPrivateLokalitetar()
  );
  updateLocationTuningVisibility();
}

function expandLocation() {
  // Åpner man ① for å bytte plass, er man ute av etterregistreringen — det er
  // den enkle veien tilbake til vanlig «nå»-registrering på samme lokalitet.
  avsluttEtterregistrering();
  const locPinned = document.getElementById('loc-pinned');
  const sectionLokasjon = document.querySelector('.section-lokasjon');
  if (locPinned) locPinned.style.display = 'none';
  if (sectionLokasjon) sectionLokasjon.style.display = '';
  // Scroll den gjenåpnede seksjonen til topp — ellers ser det ut som ingenting
  // skjer når man trykker «Bytt plass» mens man er scrollet ned i obs-lista.
  window.scrollTo({ top: 0, behavior: 'smooth' });

  // Vis forrige lokalitetsliste med en gang — uten dette sto dropdownen tom
  // (kun skjult via display:none siden forrige valg, ikke tømt) helt til
  // brukeren rørte feltet selv. Hent samtidig en fersk GPS-posisjon og nye
  // AO-lokaliteter i BAKGRUNNEN, som oppdaterer lista når den er klar — ingen
  // ventetid før noe vises, men fortsatt fersk data uten et eget GPS-trykk.
  // Gjenbruker «Hent lokasjoner»-knappen (samme knapp/flyt brukeren selv trykker) i
  // stedet for å duplisere GPS-/fetch-logikken fra location.js.
  // Samme regel som i handlePositionUpdate: GPS-dropdownen hører ikke hjemme i
  // etterregistrering. GPS-hentingen under beholdes likevel — den mater
  // kartknappen og autocomplete-sorteringen — den skal bare ikke tegne noe.
  const visDropdown = !erEtterregistreringsmodus();
  const baseSites = hentUfiltrerteLokaliteter();
  const hadCachedSites = !!(baseSites.length && dom.placeInput);
  if (hadCachedSites || skalKunVisaPrivateLokalitetar()) {
    appState.currentAoSites = setAoSiteSuggestions(
      baseSites,
      appState.currentPosition,
      visDropdown ? dom.aoSitesDropdown : null,
      dom.aoSitesEl,
      dom.placeInput,
      makeSetCurrentPlaceAndUpdate(),
      appState.currentAoSizeMeters,
      appState.locationSortMode,
      skalKunVisaPrivateLokalitetar()
    );
    updateLocationTuningVisibility();
  }
  oppdaterPrivatLokalitetVarsel();

  window.removeEventListener('ao:private-sites-updated', handlePrivateSitesUpdatedInLocation);
  window.addEventListener('ao:private-sites-updated', handlePrivateSitesUpdatedInLocation);
  // location.js sin initLocation() fester ALDRI noen click-listener på locBtn
  // hvis nettleseren mangler geolokasjon-støtte (navigator.geolocation) i det
  // hele tatt — da blir .click() en total no-op, og locBtn.disabled forblir
  // false for alltid (ingenting setter den). Uten denne sjekken kunne
  // "henter oppdaterte lokaliteter"-meldingen under bli hengende PERMANENT i
  // et slikt tilfelle, siden ingenting noensinne ville kalt
  // setAoSiteSuggestions() på nytt for å rydde den bort (se den funksjonens
  // egen selvopprydding, location.js linje ~153). Alle andre feilveier
  // (avslått tillatelse, timeout) fungerer fint — de går via samme
  // onPositionUpdate()-kall som en vellykket henting.
  const gpsStøttet = typeof navigator !== 'undefined' && !!navigator.geolocation;
  if (dom.locBtn && !dom.locBtn.disabled && gpsStøttet) {
    dom.locBtn.click();
  }
  // Tydelig TEKSTMELDING om at GPS jobber i bakgrunnen — den pulserende
  // loc-dot-prikken (setLocationStatus) alene viste seg for diskret til å
  // legges merke til når blikket er på selve lista, ikke på GPS-knappen.
  // Overskriver bevisst det setAoSiteSuggestions() over nettopp satte på
  // aoSitesEl — ryddes automatisk bort av NESTE setAoSiteSuggestions-kall
  // (den nullstiller alltid aoSitesEl aller først), altså når den ferske
  // bakgrunnsdataen faktisk er klar og lista tegnes på nytt.
  if (hadCachedSites && visDropdown && dom.locBtn && dom.aoSitesEl && gpsStøttet) {
    dom.aoSitesEl.textContent = t('main.fetching_updated_sites');
    dom.aoSitesEl.style.display = 'block';
  }
}

// ============================================================
// Posisjonshåndtering
// ============================================================
/**
 * Etter at brukeren har valgt en lokalitet: scroll ned til raden med «Art» og «Antall»
 * slik at den står øverst på skjermen. Utløses av 'lokalitet:valgt'-eventet.
 */
function scrollToArtAntallRow(e) {
  if (e?.detail?.suppressAutoKb) return;
  const row = document.getElementById('art-antall-row');
  if (!row) return;
  // Vent til ① er kollapset og layouten har satt seg, ellers scroller vi til gammel posisjon.
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      row.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });
}

function varsleLokalitetValgt(detail = null) {
  const locPinned = document.getElementById('loc-pinned');
  if (locPinned) {
    locPinned.classList.add('is-released');
  }
  document.dispatchEvent(
    detail ? new CustomEvent('lokalitet:valgt', { detail }) : new CustomEvent('lokalitet:valgt')
  );
}

document.addEventListener('lokalitet:valgt', scrollToArtAntallRow);

function extractSiteCoords(site) {
  if (!site || typeof site !== 'object') return null;
  const lat = parseFloat(site.lat ?? site.latitude ?? site.y);
  const lon = parseFloat(site.lon ?? site.lng ?? site.longitude ?? site.x);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const coords = { lat, lon };
  const accVal = parseFloat(site.raw?.accuracy ?? site.raw?.Accuracy ?? site.acc ?? site.accuracy);
  if (Number.isFinite(accVal) && accVal > 0) coords.acc = accVal;
  if (site.raw?.isPolygon && Array.isArray(site.raw.polygonCoordinates) && site.raw.polygonCoordinates.length >= 3) {
    coords.polygon = site.raw.polygonCoordinates;
  } else if (Array.isArray(site.polygon) && site.polygon.length >= 3) {
    coords.polygon = site.polygon;
  }
  if (typeof site.isMine === 'boolean') coords.isMine = site.isMine;
  const rawPriv = site.raw?.isPrivate ?? site.raw?.IsPrivate ?? site.isPrivate;
  if (rawPriv === true || rawPriv === 'true') coords.isPrivate = true;
  else if (rawPriv === false || rawPriv === 'false') coords.isPrivate = false;
  const rawSuper = site.isSuper ?? site.raw?.isSuper ?? site.raw?.IsSuper;
  if (rawSuper === true || rawSuper === 'true') coords.isSuper = true;
  else if (rawSuper === false || rawSuper === 'false') coords.isSuper = false;
  const municipality = site.municipality || site.raw?.municipalityName || site.raw?.MunicipalityName || null;
  if (typeof municipality === 'string' && municipality.trim()) coords.municipality = municipality.trim();
  const county = site.county || site.raw?.countyName || site.raw?.CountyName || null;
  if (typeof county === 'string' && county.trim()) coords.county = county.trim();
  return coords;
}

function erIdEgenPrivat(siteId) {
  if (siteId == null || siteId === '') return false;
  const numId = Number(siteId);
  if (Number.isFinite(numId) && numId < 0) return true;
  const targetId = String(siteId);
  return getCachedPrivateSites().some((s) => s && s.id != null && String(s.id) === targetId);
}

function findSiteCoordsInState(name, siteId) {
  const cachedPrivate = getCachedPrivateSites().map((s) => ({ ...s, isMine: true, isPrivate: true }));
  const pools = [appState.currentAoSites, appState.lastBboxSites, appState.unfilteredAoSites, cachedPrivate];
  const targetId = siteId != null && siteId !== '' ? String(siteId) : null;
  const targetName = typeof name === 'string' ? name.trim().toLowerCase() : '';
  if (targetId) {
    for (const pool of pools) {
      if (!Array.isArray(pool)) continue;
      for (const site of pool) {
        if (!site || site.id == null || String(site.id) !== targetId) continue;
        const c = extractSiteCoords(site);
        if (c) return c;
      }
    }
    return null;
  }
  for (const pool of pools) {
    if (!Array.isArray(pool)) continue;
    for (const site of pool) {
      if (!site) continue;
      if (targetName && typeof site.name === 'string' && site.name.trim().toLowerCase() === targetName) {
        const c = extractSiteCoords(site);
        if (c) return c;
      }
    }
  }
  return null;
}

function makeSetCurrentPlaceAndUpdate() {
  return (name, siteId = null, isMine = false, siteObj = null) => {
    avsluttEtterregistrering();
    const coords = extractSiteCoords(siteObj) || findSiteCoordsInState(name, siteId);
    const erEgenPrivat = Boolean(isMine || siteObj?.isMine || coords?.isMine || erIdEgenPrivat(siteId));
    const erPrivat = erEgenPrivat || Boolean(coords?.isPrivate || siteObj?.isPrivate);
    if (coords && erEgenPrivat) {
      coords.isMine = true;
      if (coords.isPrivate !== false) coords.isPrivate = true;
    }
    appState.currentPlaceName = name;
    appState.currentPlaceId = siteId;
    appState.currentPlaceCoords = coords;
    saveCurrentPlace(name, siteId, coords, { isMine: erEgenPrivat, isPrivate: erPrivat });
    if (dom.placeInput) {
      dom.placeInput.value = name;
      dom.placeInput.dataset.autofilled = 'true';
    }
    updateSectionStates(appState, dom);
    oppdaterPrivatLokalitetVarsel();
    collapseLocation();
    pulseSearchFieldAndFocus(appState, dom, {
      skipFocus: Boolean(appState.suppressAutoKbOnSiteSelect || appState.selectedSpecies),
    });
    varsleLokalitetValgt();
  };
}

// Satt av kartknappen når den trigger GPS-henting selv (ingen posisjon fra
// før) — så kartet kan åpnes automatisk så snart posisjonen er klar, i
// stedet for at brukeren må trykke «Hent lokasjoner» og så kartknappen på nytt.
let apneKartEtterGps = false;

// Er appen i etterregistreringsmodus? (samme nøkkel som updateModeUI leser)
function erEtterregistreringsmodus() {
  return localStorage.getItem('afterRegistrationMode') === '1';
}

// Hvor lenge et tidligere bbox-resultat regnes som en gyldig fallback ved en
// tom fersk henting (se handlePositionUpdate) — kort nok til at det kun bygger
// bro over en forbigående AO-feil, ikke lenge nok til å vise reelt utdaterte
// lokaliteter (f.eks. en offentlig lokalitet som siden er fjernet/gjort privat).
const LAST_BBOX_FALLBACK_TTL_MS = 2 * 60 * 1000;

function handlePositionUpdate(position, sites, radiusUsed = appState.currentAoSizeMeters) {
  // En gyldig, fersk GPS-fiks skal ALLTID oppdatere posisjonen — uansett om
  // AO-lokalitetene i det hele tatt kom med. Posisjonen må aldri fryse på et
  // gammelt sted bare fordi et samtidig AO-kall feilet/degraderte til tom liste.
  if (position) {
    appState.currentPosition = position;
    if (!position.isFallback) {
      saveLastKnownPosition(position);
    }
  }

  // Merge-steget (setAoSiteSuggestions → mergeAoSitesWithPrivateCache) kjøres
  // ALLTID, uansett om bbox-resultatet er tomt — det er dette steget som også
  // henter inn cache-baserte endringer (f.eks. en nyopprettet privat lokasjon,
  // se initCreateSite-kallet lenger ned og v1.53.0 i CLAUDE.md). Å hoppe over
  // det helt ved et tomt bbox-svar var en tidligere feil her: da forsvant
  // nyopprettede lokasjoner stille fordi de aldri ble slått sammen inn i lista,
  // selv om de allerede lå i privat-cachen.
  //
  // Det som derimot beskyttes er selve BBOX-INPUTEN til merget: en fersk,
  // TOM bbox-liste (feilet/degradert AO-kall — backend-konvensjonen er å
  // svare 200 med {sites:[]} på eksterne feil, se CLAUDE.md — umulig å skille
  // fra et ekte "ingen offentlige lokaliteter her" fra frontend) faller
  // tilbake til forrige kjente, ikke-tomme bbox-resultat i stedet for å late
  // som om det ikke finnes offentlige lokaliteter i det hele tatt. Spesielt
  // viktig nå som «Bytt lokasjon» (expandLocation()) trigger GPS i
  // BAKGRUNNEN uten at brukeren eksplisitt ba om en ny henting akkurat da.
  //
  // Fallback brukes KUN hvis ALLE stemmer: (1) brukeren er fortsatt innenfor
  // valgt søkeradius fra der forrige bbox-resultat faktisk ble hentet — uten
  // dette kunne en som beveget seg til et sted UTEN offentlige lokaliteter
  // (et ekte tomt resultat, ikke en feil) i stedet se gamle, fjerne
  // lokaliteter og risikere å velge feil AO-lokalitet for en observasjon;
  // (2) søkeradius er UENDRET siden — en smalere radius kan gyldig gi et tomt
  // resultat der en bredere ikke gjorde det, så et radiusbytte skal aldri
  // maskeres av den gamle, bredere lista; (3) ikke eldre enn
  // LAST_BBOX_FALLBACK_TTL_MS — kun ment å bygge bro over en forbigående
  // AO-feil, ikke vise reelt utdaterte lokaliteter på ubestemt tid. Gjelder
  // heller ikke et helt FØRSTE forsøk (ingen fallback å falle tilbake på) —
  // der vises et ekte tomt bbox-resultat normalt.
  const forrigeBboxFortsattRelevant = appState.lastBboxPosition
    && appState.currentPosition
    && appState.lastBboxSizeMeters === appState.currentAoSizeMeters
    && (Date.now() - appState.lastBboxTs) <= LAST_BBOX_FALLBACK_TTL_MS
    && haversine(
      appState.lastBboxPosition.lat, appState.lastBboxPosition.lon,
      appState.currentPosition.lat, appState.currentPosition.lon
    ) <= appState.currentAoSizeMeters;

  if (sites && sites.length) {
    appState.lastBboxSites = sites;
    appState.lastBboxPosition = position ? { lat: position.lat, lon: position.lon } : appState.currentPosition;
    // radiusUsed (radiusen FAKTISK sendt til fetchAoSites for DETTE resultatet)
    // — ikke appState.currentAoSizeMeters, som kan ha rukket å bli endret av
    // brukeren (radius-slideren) mens denne hentingen fortsatt pågikk. Uten
    // dette kunne betingelse (2) over bli lurt av en race: et resultat hentet
    // med gammel radius ble feilmerket med en NY, senere valgt radius.
    appState.lastBboxSizeMeters = radiusUsed;
    appState.lastBboxTs = Date.now();
  }
  const bboxSites = (sites && sites.length)
    ? sites
    : (forrigeBboxFortsattRelevant ? appState.lastBboxSites : []);
  // Radiusen sendt til privat-cache-avstandsfilteret i mergeAoSitesWithPrivateCache
  // skal matche radiusen bboxSites over FAKTISK ble hentet med — samme
  // forgrening som bboxSites: radiusUsed for et ferskt resultat,
  // lastBboxSizeMeters KUN når fallback-lista faktisk brukes, ellers
  // live currentAoSizeMeters (et EKTE tomt resultat, f.eks. etter at
  // brukeren nettopp har snevret inn radiusen, skal filtreres med DEN nye
  // radiusen — ikke en gammel, irrelevant en).
  const radiusForMerge = (sites && sites.length)
    ? radiusUsed
    : (forrigeBboxFortsattRelevant ? appState.lastBboxSizeMeters : appState.currentAoSizeMeters);

  // I etterregistrering skal GPS-dropdownen ALDRI vises — der velger man
  // lokalitet med autocomplete eller kart, og en posisjonsbasert liste over
  // «lokaliteter nær deg nå» er direkte misvisende for et besøk som fant sted
  // et annet sted. GPS hentes likevel (kartknappen trigger den), og resultatet
  // er fortsatt verdt å ta vare på i appState: autocomplete sorterer etter
  // avstand fra appState.currentPosition. Null-dropdown gjør at
  // setAoSiteSuggestions kun merger og returnerer, uten å tegne noe.
  appState.unfilteredAoSites = bboxSites;
  appState.currentAoSites = setAoSiteSuggestions(
    bboxSites,
    appState.currentPosition,
    erEtterregistreringsmodus() ? null : dom.aoSitesDropdown,
    dom.aoSitesEl,
    dom.placeInput,
    makeSetCurrentPlaceAndUpdate(),
    radiusForMerge,
    appState.locationSortMode,
    skalKunVisaPrivateLokalitetar()
  );
  if (!isOfflineMode() && appState.currentAoSites && appState.currentAoSites.length > 0) {
    saveOpportunisticOfflineLocations(appState.currentAoSites).catch(() => {});
  }
  updateSectionStates(appState, dom);
  updateMapBtnVisibility();
  updateCreateSiteBtnVisibility(appState.currentPosition);
  // Første gang et søk faktisk ga lokaliteter, er det noe å avgrense og
  // sortere — da først hører Radius/Sortering hjemme på skjermen.
  updateLocationTuningVisibility();
  document.dispatchEvent(new CustomEvent('lokalitet:posisjon-oppdatert'));

  if (apneKartEtterGps) {
    apneKartEtterGps = false;
    const hasCurrentPos = (position && typeof position.lat === 'number' && typeof position.lon === 'number' && !position.isFallback);
    let mapCenter;
    if (hasCurrentPos) {
      mapCenter = appState.currentPosition;
    } else {
      const lastKnown = loadLastKnownPosition();
      mapCenter = (lastKnown && typeof lastKnown.lat === 'number' && typeof lastKnown.lon === 'number')
        ? { ...lastKnown, isFallback: true, isLastKnown: true }
        : DEFAULT_MAP_CENTER;
    }
    const mapOptions = {
      ...(appState.miniMapView
        && typeof appState.miniMapView.lat === 'number'
        && typeof appState.miniMapView.lon === 'number'
        ? { initialView: { ...appState.miniMapView } }
        : {}),
      ...(skalKunVisaPrivateLokalitetar() ? { hideOthersPrivate: true } : {}),
    };
    savePendingSpeciesDraft(appState, dom);
    openMapPage(mapCenter, appState.currentAoSites, appState.currentAoSizeMeters, appState.selectedSpeciesGroup, '/', mapOptions);
  }
}

// Bytt sorteringsmodus for lokasjonsforslaget. Gjenbruker allerede hentede
// sites — trenger ikke ny GPS-runde for å sortere om.
function setLocationSortMode(mode) {
  if (mode !== 'standard' && mode !== 'avstand') return;
  appState.locationSortMode = mode;
  saveLocationSortMode(mode);

  if (dom.locSortStandardBtn) dom.locSortStandardBtn.setAttribute('aria-checked', String(mode === 'standard'));
  if (dom.locSortAvstandBtn) dom.locSortAvstandBtn.setAttribute('aria-checked', String(mode === 'avstand'));

  const baseSites = hentUfiltrerteLokaliteter();
  if (baseSites.length) {
    appState.currentAoSites = setAoSiteSuggestions(
      baseSites,
      appState.currentPosition,
      dom.aoSitesDropdown,
      dom.aoSitesEl,
      dom.placeInput,
      makeSetCurrentPlaceAndUpdate(),
      appState.currentAoSizeMeters,
      appState.locationSortMode,
      skalKunVisaPrivateLokalitetar()
    );
  }
}

function hentUfiltrerteLokaliteter() {
  if (appState.lastBboxSites && appState.lastBboxSites.length) return appState.lastBboxSites;
  if (appState.unfilteredAoSites && appState.unfilteredAoSites.length) return appState.unfilteredAoSites;
  return appState.currentAoSites || [];
}

function oppdaterFugleAktivitetsOversettelser() {
  if (!dom.activitySelect) return;
  Array.from(dom.activitySelect.options).forEach((opt) => {
    if (opt.value === '') {
      opt.textContent = t('index.common.not_specified');
    } else if (opt.dataset && opt.dataset.canonicalLabel) {
      opt.textContent = activityDisplayName(opt.dataset.canonicalLabel);
    }
  });
}

// ============================================================
// Event listeners
// ============================================================
function setupEventListeners() {
  // Utvid ① Lokasjon fra festet kompakt linje (ingen auto-GPS)
  const locChangeBtn = document.getElementById('loc-change-btn');
  const locPinnedLabel = document.getElementById('loc-pinned-label');
  if (locChangeBtn) locChangeBtn.addEventListener('click', expandLocation);
  if (locPinnedLabel) locPinnedLabel.addEventListener('click', expandLocation);

  // Sorteringsvalg for lokasjonsforslaget: standard (type + avstand) eller
  // kun avstand
  if (dom.locSortStandardBtn) {
    dom.locSortStandardBtn.setAttribute('aria-checked', String(appState.locationSortMode === 'standard'));
    dom.locSortStandardBtn.addEventListener('click', () => setLocationSortMode('standard'));
  }
  if (dom.locSortAvstandBtn) {
    dom.locSortAvstandBtn.setAttribute('aria-checked', String(appState.locationSortMode === 'avstand'));
    dom.locSortAvstandBtn.addEventListener('click', () => setLocationSortMode('avstand'));
  }

  // Blyant i gruppeoverskrifta i ③: bytt aktiv lokalitet tilbake til den
  // gruppens sted, uten å måtte søke det opp på nytt. Observasjons-modulen
  // eier ikke appState, så den varsler hit via CustomEvent.
  // «Legg til på alle obs» i medobs-modalen (index.html). Må gå via appState —
  // en direkte skriving til localStorage ble overskrevet av neste saveState().
  // Synkron: modalen leser `detail.antall` rett etter dispatch.
  document.addEventListener('obs:medobs-alle', async (e) => {
    const nye = (e.detail && e.detail.coObservers) || [];
    const obs = appState.observations;
    if (nye.length === 0) return;
    if (obs.length === 0) { alert(t('main.no_observations')); return; }
    const navn = nye.map((it) => (it && typeof it === 'object' ? it.name : it)).join(', ');
    const ok = await showConfirmDialog({
      id: 'medobs-apply-all-dialog',
      title: t('main.medobs_apply_all_title'),
      message: t('main.medobs_apply_all_confirm', { names: navn, n: obs.length }),
      cancelText: t('common.cancel'),
      confirmText: t('main.medobs_apply_all_btn'),
    });
    if (!ok) return;
    obs.forEach((o) => { o.coObservers = leggTilMedobservatorer(o.coObservers, nye); });
    saveState();
    doRenderObservations();
    if (typeof e.detail.onDone === 'function') e.detail.onDone(obs.length);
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
    if (e.persisted) {
      hentOgFjernVentendeKartvalg();
      hentOgFjernVentendeEditKartvalg();
      const gjeldende = loadCurrentPlace();
      if (gjeldende) {
        appState.currentPlaceName = gjeldende.placeName;
        appState.currentPlaceId = gjeldende.placeId;
        appState.currentPlaceCoords = gjeldende.coords || null;
        if (dom.placeInput) {
          dom.placeInput.value = gjeldende.placeName;
          dom.placeInput.dataset.autofilled = 'true';
        }
        collapseLocation();
        updateSectionStates(appState, dom);
        varsleLokalitetValgt({ suppressAutoKb: true });
      } else if (isCurrentPlaceCleared()) {
        appState.currentPlaceName = '';
        appState.currentPlaceId = null;
        appState.currentPlaceCoords = null;
        if (dom.placeInput) {
          dom.placeInput.value = '';
          dom.placeInput.dataset.autofilled = 'false';
        }
        expandLocation();
        updateSectionStates(appState, dom);
        document.dispatchEvent(new CustomEvent('lokalitet:valgt', { detail: { suppressAutoKb: true } }));
      }
    }
  });

  document.addEventListener('obs:bruk-lokalitet', (e) => {
    const placeName = (e.detail && e.detail.placeName || '').trim();
    if (!placeName) return;
    const placeId = (e.detail && e.detail.placeId) || null;
    const preservedCoords = findSiteCoordsInState(placeName, placeId)
      || ((appState.currentPlaceName || '').trim().toLowerCase() === placeName.toLowerCase()
        ? appState.currentPlaceCoords
        : null);
    const erEgenPrivat = Boolean(preservedCoords?.isMine) || erIdEgenPrivat(placeId);
    const erPrivat = erEgenPrivat || Boolean(preservedCoords?.isPrivate);
    appState.currentPlaceName = placeName;
    appState.currentPlaceId = placeId;
    if (preservedCoords) appState.currentPlaceCoords = preservedCoords;
    saveCurrentPlace(placeName, appState.currentPlaceId, preservedCoords, {
      isMine: erEgenPrivat,
      isPrivate: erPrivat,
    });
    if (dom.placeInput) {
      dom.placeInput.value = placeName;
      dom.placeInput.dataset.autofilled = 'true';
    }
    // Å gå tilbake hit er en etterregistrering inn i besøket, ikke noe man ser
    // nå: nye arter får besøkets starttidspunkt (se observation-commit.js).
    // Vil man registrere et *nytt* besøk på samme sted, velger man lokaliteten
    // på vanlig måte i ① i stedet — da blir tida «nå».
    appState.etterregVisitKey = (e.detail && e.detail.visitKey) || null;
    updateSectionStates(appState, dom);
    collapseLocation();
    oppdaterEtterregMerke();
    // Brukeren står nede i obs-lista når hen trykker — ta hen tilbake til
    // toppen der art-feltet står, ellers ser det ut som ingenting skjedde.
    window.scrollTo({ top: 0, behavior: 'smooth' });
    const span = appState.etterregVisitKey
      ? getVisitTimeSpan(appState.observations, appState.etterregVisitKey)
      : null;
    const tid = visittid(span);
    // Lett advarsel ved låst besøk: brukeren har selv sagt at besøket er
    // avsluttet, så det skal ikke være stille at nye arter havner der — og
    // enda mindre at klokka settes tilbake i tid. Ikke-blokkerende med vilje.
    if (e.detail && e.detail.visitLocked) {
      showToast(
        t('main.visit.back_locked', { place: placeName, tid }),
        { raw: true, borderColor: '#f59e0b', duration: 3500 }
      );
    } else {
      showToast(t('main.visit.back', { place: placeName }) + (tid ? t('main.visit.back_time_suffix', { tid }) : ''), { raw: true });
    }
    pulseSearchFieldAndFocus(appState, dom);
  });

  const includeSubtaxaCheckbox = document.getElementById('include-subtaxa');
  if (includeSubtaxaCheckbox) {
    includeSubtaxaCheckbox.addEventListener('change', () => {
      fetchResults(dom.input.value, appState, dom, callbacks);
    });
  }

  if (dom.placeInput) {
    // Debounces lagringen til localStorage (samme mønster som radiusHentTimer
    // under) — uten den skriver hvert enkelt tastetrykk i et manuelt innslått
    // stedsnavn synkront til disk.
    let placeInputSaveTimer = null;
    dom.placeInput.addEventListener('input', () => {
      // Manuell redigering fjerner alltid ID — ID kjem berre frå dropdown-val
      avsluttEtterregistrering();
      appState.currentPlaceId = null;
      dom.placeInput.dataset.autofilled = 'false';
      appState.currentPlaceName = dom.placeInput.value;
      clearTimeout(placeInputSaveTimer);
      const name = appState.currentPlaceName;
      placeInputSaveTimer = setTimeout(() => {
        if (name.trim()) saveCurrentPlace(name, null, null, { isMine: false, isPrivate: false });
        else clearCurrentPlace();
      }, 400);
      updateSectionStates(appState, dom);
    });
  }
  if (dom.countInput) {
    dom.countInput.addEventListener('input', () => updateSectionStates(appState, dom));
  }
  if (dom.countEstimatedRow) {
    dom.countEstimatedRow.style.display = 'flex';
  }
  if (dom.countUnknownRow && loadAllowUnknownCount()) {
    dom.countUnknownRow.style.display = 'flex';
  }
  if (dom.countUnknownCheckbox) {
    dom.countUnknownCheckbox.addEventListener('change', () => {
      if (dom.countUnknownCheckbox.checked) {
        dom.countInput.value = '';
      } else if (!dom.countInput.value.trim()) {
        dom.countInput.value = '1';
      }
      updateSectionStates(appState, dom);
    });
  }
  if (dom.genderSelect) {
    dom.genderSelect.addEventListener('change', () => {
      if (dom.genderPairHint && dom.genderSelect.value) {
        dom.genderPairHint.textContent = '';
        dom.genderPairHint.style.display = 'none';
      }
    });
  }
  if (dom.input) {
    dom.input.addEventListener('input', () => updateSectionStates(appState, dom));
    bindLockedSpeciesSearchPrompt(dom);
  }

  // Søkefelt
  dom.input.addEventListener('input', () => {
    // Ved første tastetrykk etter registrering - nullstill state
    // IKKE tøm feltet - .select() gjør at første tastetrykk automatisk erstatter teksten
    if (dom.input.dataset.pendingClear === 'true') {
      dom.input.dataset.pendingClear = 'false';
      appState.selectedSpecies = null;
      appState.voiceConfirmPending = false;
      delete dom.input.dataset.voiceConfirmPending;
      dom.input.classList.remove('species-selected');
      try { window.nyttaar?.updateSpeciesAlert?.(null); } catch { /* Ignorer */ }
      updateSectionStates(appState, dom);
    }

    if (appState.searchPulseTimeout) {
      clearTimeout(appState.searchPulseTimeout);
      appState.searchPulseTimeout = null;
    }
    dom.input.classList.remove('field-highlight');

    if (!dom.input.value.trim()) {
      delete appState._preserveSpeciesWithoutLocation;
    }

    if (appState.selectedSpecies || appState.voiceConfirmPending) {
      delete appState._preserveSpeciesWithoutLocation;
      appState.selectedSpecies = null;
      appState.voiceConfirmPending = false;
      delete dom.input.dataset.voiceConfirmPending;
      dom.input.classList.remove('species-selected');
      try { window.nyttaar?.updateSpeciesAlert?.(null); } catch { /* Ignorer */ }
      dom.countInput.disabled = true;
      dom.countInput.value = dom.countUnknownCheckbox?.checked ? '' : '1';
      dom.activitySelect.disabled = true;
      dom.activitySubmitBtn.disabled = true;
      dom.ageSelect.disabled = true;
      dom.genderSelect.disabled = true;
      // Denne handleren kjører etter listeneren over (samme event) som allerede
      // kalte updateSectionStates() med den GAMLE arten — sjeldenhetsboksen ville
      // ellers blitt hengende synlig for en art brukeren nettopp forlot.
      updateSectionStates(appState, dom);
    }
    if (appState.debounceTimer) {
      clearTimeout(appState.debounceTimer);
    }
    const activeIds = getActiveSearchGroupIds('8');
    const erKunLokalFugl = !Array.isArray(activeIds) || activeIds.length === 0 || (activeIds.length === 1 && String(activeIds[0]) === '8');
    const debounceMs = erKunLokalFugl ? 30 : 300;
    appState.debounceTimer = setTimeout(() => {
      fetchResults(dom.input.value, appState, dom, callbacks);
    }, debounceMs);
  });

  dom.input.addEventListener('focus', () => {
    // Re-select teksten hvis pendingClear (hvis bruker klikker i stedet for å skrive)
    if (dom.input.dataset.pendingClear === 'true') {
      dom.input.select();
    } else if (appState.selectedSpecies) {
      dom.input.select();
    }
  });

  dom.input.addEventListener('keydown', (e) => {
    if (!appState.currentResults.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      appState.activeIndex = (appState.activeIndex + 1) % appState.currentResults.length;
      renderResults(appState, dom);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      appState.activeIndex = (appState.activeIndex - 1 + appState.currentResults.length) % appState.currentResults.length;
      renderResults(appState, dom);
    } else if (e.key === 'Enter') {
      if (appState.activeIndex >= 0) {
        e.preventDefault();
        chooseItem(appState.activeIndex, appState, dom, callbacks);
      }
    }
  });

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
      avvelgOffentligLokalitetVedIkkeFugl(appState.groupMeta);
    }
    oppdaterLokalitetsforslagForGruppe();
    oppdaterPrivatLokalitetVarsel();
    if (dom.input && dom.input.value.trim() && !appState.selectedSpecies) {
      fetchResults(dom.input.value, appState, dom, callbacks);
    }
    updateSectionStates(appState, dom);
  });

  document.addEventListener('felt:mini-map-sites-loaded', (e) => {
    if (!skalKunVisaPrivateLokalitetar() && (e?.detail?.count || 0) > 0) {
      oppdaterLokalitetsforslagForGruppe();
    }
  });

  dom.countInput.addEventListener('keydown', (e) => {
    // Tillat kun sifre, navigasjon og kontrolltaster
    const allowed = ['Backspace', 'Delete', 'Tab', 'Enter', 'ArrowLeft', 'ArrowRight', 'Home', 'End'];
    if (!allowed.includes(e.key) && !e.ctrlKey && !e.metaKey && !/^[0-9]$/.test(e.key)) {
      e.preventDefault();
      return;
    }
    if (e.key !== 'Enter') return;
    if (!appState.selectedSpecies) return;
    const raw = dom.countInput.value.trim();
    const num = parseInt(raw, 10);
    if (!raw || isNaN(num) || num <= 0) return;
    if (dom.activitySelect && !dom.activitySelect.disabled) {
      dom.activitySelect.focus();
    }
  });

  if (dom.activitySubmitBtn) {
    dom.activitySubmitBtn.addEventListener('click', commitFromActivity);
  }

  if (dom.activitySelect) {
    dom.activitySelect.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') commitFromActivity();
    });
    // Fjernet auto-commit ved dropdown-endring - bruker må klikke grønn knapp
    // Pills (hurtigvalg) lagrer fortsatt umiddelbart
  }

  const apneKartForAktivPlass = () => {
    hentOgFjernVentendeKartvalg();
    hentOgFjernVentendeEditKartvalg();
    // Kartet opnar på lokaliteten vald i hovudskjemaet når posisjonen er kjend.
    handleOpenMapImmediately({ fokus: valgtLokalitetMedPosisjon() });
  };

  if (dom.locMapBtn) {
    dom.locMapBtn.style.display = '';
    dom.locMapBtn.addEventListener('click', apneKartForAktivPlass);
  }

  const locPinnedMapBtn = document.getElementById('loc-pinned-map-btn');
  if (locPinnedMapBtn) {
    locPinnedMapBtn.addEventListener('click', apneKartForAktivPlass);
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
          settLokalitet: makeSetCurrentPlaceAndUpdate(),
          onlyPrivate: skalKunVisaPrivateLokalitetar(),
        });
      } finally {
        locPinnedNaermesteBtn.disabled = false;
      }
    });
  }

  if (dom.aoSizeInput) {
    const aoSizeValueEl = document.getElementById('ao-size-value');
    const renderRadiusValue = (v) => {
      if (aoSizeValueEl) aoSizeValueEl.textContent = formatRadius(v);
    };

    // Last lagret radius fra localStorage
    const savedRadius = loadAoSearchRadius();
    dom.aoSizeInput.value = savedRadius;
    appState.currentAoSizeMeters = savedRadius;
    renderRadiusValue(savedRadius);

    dom.aoSizeInput.addEventListener('input', () => {
      const v = parseFloat(dom.aoSizeInput.value);
      if (isNaN(v) || v <= 0) return;
      appState.currentAoSizeMeters = v;
      saveAoSearchRadius(v);
      renderRadiusValue(v);
    });

    // Hent lokaliteter på nytt når slideren slippes. Uten dette var radiusen
    // en innstilling uten synlig virkning: man dro den til 3 km, ingenting
    // skjedde, og man måtte gjette seg til at «Hent lokasjoner» måtte trykkes
    // på nytt for at den skulle bety noe.
    //
    // 'change' og ikke 'input': 'input' fyrer for hvert piksel man drar, og
    // ville sendt en byge med AO-kall under ett eneste dratak. 'change' fyrer
    // når brukeren slipper — ett kall per bevisst endring. Debouncen under er
    // likevel beholdt, siden tastaturnavigasjon på en range-input (piltaster)
    // sender 'change' per trinn.
    let radiusHentTimer = null;
    dom.aoSizeInput.addEventListener('change', () => {
      const v = parseFloat(dom.aoSizeInput.value);
      if (isNaN(v) || v <= 0) return;
      clearTimeout(radiusHentTimer);
      radiusHentTimer = setTimeout(() => hentLokaliteterForRadius(v), 250);
    });
  }

  if (dom.exportBtn) dom.exportBtn.addEventListener('click', () => handleExport(appState.observations, dom));
  if (dom.copyBtn) dom.copyBtn.addEventListener('click', () => handleCopy(appState.observations, dom));
  if (dom.copyOpenBtn) dom.copyOpenBtn.addEventListener('click', () => handleCopyAndOpen(appState.observations, dom));
  if (dom.copyAo3Btn) dom.copyAo3Btn.addEventListener('click', () => handleCopyAo3(appState.observations, dom, callbacks));
  if (dom.shareBtn) dom.shareBtn.addEventListener('click', () => openShareDialog(appState.observations));
  kobleAo2HjelpeKnapper();
  if (dom.clearBtn) dom.clearBtn.addEventListener('click', () => handleClear(appState.observations, dom, callbacks));
  if (dom.aoDirectBtn) dom.aoDirectBtn.addEventListener('click', () => handleDirectSend(appState.observations, dom, callbacks, { countdownMs: SEND_COUNTDOWN_MS }));
  if (dom.showAllOnMapBtn) dom.showAllOnMapBtn.addEventListener('click', handleShowAllOnMap);

  if (dom.aoDirectAutoClear) {
    dom.aoDirectAutoClear.checked = loadAoDirectAutoClear();
    dom.aoDirectAutoClear.addEventListener('change', () => {
      saveAoDirectAutoClear(dom.aoDirectAutoClear.checked);
    });
  }
}

// Oppdater stil på kart-ikonet basert på posisjon. Knappen er alltid synlig
// og åpner kartet umiddelbart. Her styres den «aktive» glødende stilen som viser om
// vi har en GPS-posisjon klar.
function updateMapBtnVisibility() {
  const mapButtons = [dom.locMapBtn, document.getElementById('loc-pinned-map-btn')].filter(Boolean);
  const hasPos = appState.currentPosition && typeof appState.currentPosition.lat === 'number' && typeof appState.currentPosition.lon === 'number';

  mapButtons.forEach((btn) => {
    btn.style.display = '';
    if (hasPos) {
      btn.style.background = 'var(--accent)';
      btn.style.color = 'white';
      btn.style.borderColor = 'var(--accent)';
      btn.style.boxShadow = '0 0 0 3px #22c55e55, 0 2px 8px rgba(59,130,246,0.18)';
      btn.style.fontWeight = 'bold';
      btn.title = t('main.map_btn.show_title');
      btn.classList.add('map-btn-active');
    } else {
      btn.style.background = '';
      btn.style.color = '';
      btn.style.borderColor = '';
      btn.style.boxShadow = '';
      btn.style.fontWeight = '';
      btn.title = t('main.map_btn.open_title');
      btn.classList.remove('map-btn-active');
    }
  });
}

// Gjør funksjonen globalt tilgjengelig for andre moduler (f.eks. location.js)
window.updateMapBtnVisibility = updateMapBtnVisibility;

// ============================================================
// Initialisering
// ============================================================
async function init() {
  loadState();
  oppdaterOverforingsknapper = initArbeidslisteOverforing({
    synligeFunn: () => appState.observations,
    listeEndret: () => {
      avsluttEtterregistrering();
      loadState();
      doRenderObservations();
    },
    varsle: showToast,
    sendingPagar: aoSendingPagar,
  });
  // Når ei innhenta arbeidsliste blir gjenopna via Web Lock, må me venta på
  // at ho er innlasta før me handsamar ventende kartval frå /map.html.
  if (oppdaterOverforingsknapper?.gjenapningPaagaar) {
    appState._venterPaInnhentetListe = true;
    await oppdaterOverforingsknapper.klar;
  }

  if (dom.placeInput && !dom.placeInput.value) {
    dom.placeInput.value = '';
    appState.currentPlaceName = '';
  }

  // Sjekk om bruker har valgt lokalitet fra kartet
  const ventendeGruppe = hentOgFjernVentendeKartvalg();
  const ventendeEdit = hentOgFjernVentendeEditKartvalg();
  const pendingSpeciesDraft = consumePendingSpeciesDraft();
  let pendingSpeciesDraftRestored = false;
  const selectedLocation = localStorage.getItem('selectedLocation');
  let gruppeKartvalg = null;
  let editKartvalg = null;
  if (selectedLocation) {
    const selectedLocationId = localStorage.getItem('selectedLocationId');
    const selectedLocationIsMine = localStorage.getItem('selectedLocationIsMine') === '1';
    const valgtId = selectedLocationId ? parseInt(selectedLocationId, 10) || selectedLocationId : null;
    let valgtCoords = null;
    try {
      const rawCoords = localStorage.getItem('selectedLocationCoords');
      if (rawCoords) valgtCoords = extractSiteCoords(JSON.parse(rawCoords));
    } catch (_) {}
    const erEgenPrivat = selectedLocationIsMine || Boolean(valgtCoords?.isMine) || erIdEgenPrivat(valgtId);
    const erPrivat = erEgenPrivat || Boolean(valgtCoords?.isPrivate);
    if (valgtCoords && erEgenPrivat) {
      valgtCoords.isMine = true;
      if (valgtCoords.isPrivate !== false) valgtCoords.isPrivate = true;
    }
    if (ventendeEdit && appState.observations[ventendeEdit.index]) {
      editKartvalg = { ...ventendeEdit, placeName: selectedLocation, placeId: valgtId };
    } else if (ventendeGruppe && visitExists(appState.observations, ventendeGruppe.visitKey)) {
      gruppeKartvalg = { ...ventendeGruppe, sted: { navn: selectedLocation, id: valgtId } };
    } else {
      avsluttEtterregistrering();
      appState.currentPlaceName = selectedLocation;
      appState.currentPlaceId = valgtId;
      appState.currentPlaceCoords = valgtCoords;
      if (dom.placeInput) {
        dom.placeInput.value = selectedLocation;
        dom.placeInput.dataset.autofilled = 'true';
      }
      saveCurrentPlace(selectedLocation, appState.currentPlaceId, valgtCoords, {
        isMine: erEgenPrivat,
        isPrivate: erPrivat,
      });
      if (pendingSpeciesDraft) {
        pendingSpeciesDraftRestored = applyPendingSpeciesDraft(pendingSpeciesDraft, appState, dom);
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
    const gjeldende = loadCurrentPlace();
    if (gjeldende) {
      appState.currentPlaceName = gjeldende.placeName;
      appState.currentPlaceId = gjeldende.placeId;
      appState.currentPlaceCoords = gjeldende.coords || null;
      if (dom.placeInput) {
        dom.placeInput.value = gjeldende.placeName;
        dom.placeInput.dataset.autofilled = 'true';
      }
    } else if (isCurrentPlaceCleared()) {
      appState.currentPlaceName = '';
      appState.currentPlaceId = null;
      appState.currentPlaceCoords = null;
      if (dom.placeInput) {
        dom.placeInput.value = '';
        dom.placeInput.dataset.autofilled = 'false';
      }
    } else if (appState.currentPlaceName) {
      const fallbackCoords = findSiteCoordsInState(appState.currentPlaceName, appState.currentPlaceId);
      const erEgenPrivat = Boolean(fallbackCoords?.isMine) || erIdEgenPrivat(appState.currentPlaceId);
      const erPrivat = erEgenPrivat || Boolean(fallbackCoords?.isPrivate);
      if (fallbackCoords) appState.currentPlaceCoords = fallbackCoords;
      saveCurrentPlace(appState.currentPlaceName, appState.currentPlaceId, fallbackCoords, {
        isMine: erEgenPrivat,
        isPrivate: erPrivat,
      });
    }
  }

  initArtsgruppeVelger({
    currentGroupId: '8',
    triggerBtn: document.getElementById('species-group-trigger'),
    iconEl: document.getElementById('species-group-icon'),
  })
    .then(({ groups }) => {
      appState.enabledSpeciesGroups = groups;
      const meta8 = (groups || []).find((g) => String(g?.id) === String(appState.selectedSpeciesGroup || '8'));
      if (meta8 && !appState.groupMeta) {
        appState.groupMeta = meta8;
      }
      preloadSpeciesGroupLists(
        getActiveSearchGroupIds(appState.selectedSpeciesGroup, appState.enabledSpeciesGroups)
      ).catch(() => {});
      updateSectionStates(appState, dom);
    })
    .catch(() => {});

  setupEventListeners();

  if (dom.placeInput && !autocompleteCleanup) {
    autocompleteCleanup = initAutocomplete(
      dom.placeInput,
      (name, id, isMine) => {
        avsluttEtterregistrering();
        const dsLat = parseFloat(dom.placeInput.dataset.selectedLat);
        const dsLon = parseFloat(dom.placeInput.dataset.selectedLon);
        const dsCoords = Number.isFinite(dsLat) && Number.isFinite(dsLon)
          ? {
              lat: dsLat,
              lon: dsLon,
              isMine: Boolean(isMine),
              isPrivate: Boolean(isMine) || dom.placeInput.dataset.selectedIsPrivate === '1',
              isSuper: dom.placeInput.dataset.selectedIsSuper === '1',
            }
          : null;
        const stateCoords = findSiteCoordsInState(name, id);
        const coords = stateCoords
          ? {
              ...stateCoords,
              isMine: Boolean(isMine || stateCoords.isMine),
              isPrivate: Boolean(isMine || stateCoords.isPrivate || dsCoords?.isPrivate),
              isSuper: Boolean(stateCoords.isSuper || dsCoords?.isSuper),
            }
          : dsCoords;
        const erEgenPrivat = Boolean(isMine || stateCoords?.isMine || erIdEgenPrivat(id));
        const erPrivat = erEgenPrivat || Boolean(coords?.isPrivate || dom.placeInput.dataset.selectedIsPrivate === '1');
        if (coords && erEgenPrivat) {
          coords.isMine = true;
          if (coords.isPrivate !== false) coords.isPrivate = true;
        }
        appState.currentPlaceName = name;
        appState.currentPlaceId = id;
        appState.currentPlaceCoords = coords;
        saveCurrentPlace(name, id, coords, { isMine: erEgenPrivat, isPrivate: erPrivat });
        dom.placeInput.dataset.autofilled = 'true';
        updateSectionStates(appState, dom);
        oppdaterPrivatLokalitetVarsel();
        collapseLocation();
        varsleLokalitetValgt();
      },
      () => appState.currentPosition,
      () => appState.selectedSpeciesGroup || '8'
    );
  }

  updateSectionStates(appState, dom);

  // Gjenopprettet/sticky plass ved oppstart → vis festet kompakt linje
  if (dom.placeInput && dom.placeInput.value.trim()) {
    collapseLocation();
  }

  // Hvis lokalitet ble valgt fra kart for hovedskjemaet, sett fokus på art-feltet
  // (berre dersom brukaren ikkje allereie skreiv inn art før kartvalet)
  if (selectedLocation && !gruppeKartvalg && !editKartvalg) {
    const hasRestoredSpecies = Boolean(appState.selectedSpecies);
    appState.pendingMapLocationOpenSearch = !hasRestoredSpecies;
    pulseSearchFieldAndFocus(appState, dom, { skipFocus: hasRestoredSpecies });
    varsleLokalitetValgt();
  }

  initLocation(
    { locBtn: dom.locBtn, locMapBtn: dom.locMapBtn, locDot: dom.locDot, locText: dom.locText },
    handlePositionUpdate,
    appState.currentAoSizeMeters
  );

  // Initialiser opprett-lokasjon-funksjonalitet
  initCreateSite(
    () => appState.currentPosition,
    () => appState.currentPlaceName,
    (name, siteId) => {
      // Brukeren opprettet lokasjonen fordi hen er der nå — velg den automatisk
      // som gjeldende lokasjon, i stedet for å la ① stå uendret. Nyopprettede
      // lokasjoner i AO er alltid brukerens egne private lokaliteter.
      makeSetCurrentPlaceAndUpdate()(name, siteId, true, appState.currentPosition);
      // Re-hent AO-sites etter opprettelse. Radius fanges i en lokal variabel
      // FØR kallet, slik at et eventuelt radiusbytte fra brukeren mens dette
      // kallet pågår ikke feilmerker resultatet med feil radius i
      // handlePositionUpdate() sin ferskhets-sjekk (se der for begrunnelse).
      if (appState.currentPosition) {
        const radiusForDetteKallet = appState.currentAoSizeMeters;
        fetchAoSites(appState.currentPosition.lat, appState.currentPosition.lon, radiusForDetteKallet)
          .then(sites => handlePositionUpdate(appState.currentPosition, sites, radiusForDetteKallet))
          .catch(() => {});
      }
    }
  );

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
  document.addEventListener('artsnavn:lastet', () => {
    if (appState.observations.length) doRenderObservations();
  });

  if (gruppeKartvalg) {
    apneGruppeRedigeringForBesok(gruppeKartvalg.visitKey, gruppeKartvalg);
  } else if (editKartvalg) {
    openEditModal(appState.observations, editKartvalg.index, () => {
      doRenderObservations();
      saveState();
    }, editKartvalg);
  }

  loadActivities()
    .then((activities) => {
      appState.groupLists = normaliserArtsgruppeLister('8', { activities });
      const noneOpt = document.createElement('option');
      noneOpt.value = '';
      noneOpt.textContent = t('index.common.not_specified');
      dom.activitySelect.appendChild(noneOpt);
      activities.forEach(a => {
        const opt = document.createElement('option');
        opt.value = a.value;
        opt.dataset.canonicalLabel = a.label;
        if (a.group) opt.dataset.activityGroup = a.group;
        opt.textContent = activityDisplayName(a.label);
        if (a.selected) opt.selected = true;
        dom.activitySelect.appendChild(opt);
      });
      renderActivityPills(
        dom,
        commitFromActivity,
        appState.selectedSpeciesGroup || '8',
        appState.groupMeta?.defaultPills || null
      );
      if (pendingSpeciesDraftRestored) {
        applyPendingSpeciesDraft(pendingSpeciesDraft, appState, dom, { applyFieldsOnly: true });
        updateSectionStates(appState, dom);
      }
    })
    .catch((e) => {
      console.error('Kunne ikke laste aktiviteter:', e);
    });

  logPageView();
  // Hold modalfelt og Lagre over skjermtastaturet (iOS 26), se modal-tastatur.js
  initModalTastatur();
  // Spør før avslutting ved tilbakeknapp på Android på rapporteringsbiletet.
  initAndroidExitConfirm();
  // Gult banner når Artsobservasjoner er nede, se ao-status.js
  initAoStatus();
  // Lokalt/offline talesøk (NB-Whisper + Web Speech fallback) for art og lokalitet, se tale.js
  initTale({
    state: appState,
    dom,
    getSpeciesGroup: () => appState.selectedSpeciesGroup || '8',
    getSpeciesGroups: () => getActiveSearchGroupIds(appState.selectedSpeciesGroup || '8', appState.enabledSpeciesGroups),
    speciesGroupMeta: () => appState.groupMeta || null,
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
        chooseItem(idx, appState, dom, callbacks, { preserveResults: true, item });
      } else {
        appState.currentResults = [item];
        appState.activeIndex = 0;
        chooseItem(0, appState, dom, callbacks);
      }
    },
    velgLokalitet: (site) => {
      if (!site || !site.name) return;
      appState.suppressAutoKbOnSiteSelect = true;
      try {
        makeSetCurrentPlaceAndUpdate()(site.name, site.id ?? null, Boolean(site.isMine), site);
      } finally {
        appState.suppressAutoKbOnSiteSelect = false;
      }
    },
    hentLokaliteter: async () => {
      const offlineSites = await getAllOfflineLocations().catch(() => []);
      const combined = [
        ...(appState.currentAoSites || []),
        ...(appState.unfilteredAoSites || []),
        ...(appState.lastBboxSites || []),
        ...(getCachedPrivateSites() || []),
        ...(Array.isArray(offlineSites) ? offlineSites : []),
      ];
      const pos = appState.currentPosition;
      const hasPos = pos && typeof pos.lat === 'number' && typeof pos.lon === 'number' && !pos.isFallback;
      if (!hasPos) return combined;
      return combined
        .map((site) => {
          if (!site) return site;
          const lat = site.lat ?? site.latitude ?? site.coords?.lat;
          const lon = site.lon ?? site.longitude ?? site.coords?.lon;
          if (typeof lat !== 'number' || typeof lon !== 'number') return site;
          const dLat = (lat - pos.lat) * 111.32;
          const dLon = (lon - pos.lon) * 111.32 * Math.cos((pos.lat * Math.PI) / 180);
          return { ...site, distanceKm: Math.hypot(dLat, dLon) };
        })
        .sort((a, b) => (a?.distanceKm ?? Infinity) - (b?.distanceKm ?? Infinity));
    },
  });
  oppdaterVarselBjelle();
  // Tilbake fra /varsler.html via bfcache: init kjøres ikke på nytt.
  window.addEventListener('pageshow', (e) => { if (e.persisted) oppdaterVarselBjelle(); });
}

const VARSEL_BJELLE_PA_SVG = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>';
const VARSEL_BJELLE_AV_SVG = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.73 21a2 2 0 0 1-3.46 0"/><path d="M18.63 13A17.89 17.89 0 0 1 18 8"/><path d="M6.26 6.26A5.86 5.86 0 0 0 6 8c0 7-3 9-3 9h14"/><path d="M18 8a6 6 0 0 0-9.33-5"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';

/**
 * Viser aktiv bjelle når denne eininga har push-varsel på, og bjelle med strek
 * over elles. HTML-en startar som av, så ein nettlesar utan push (eller ein
 * service worker som aldri blir klar) står trygt på «av».
 */
async function oppdaterVarselBjelle() {
  const knapp = document.getElementById('varsler-header-btn');
  if (!knapp) return;
  let pa = false;
  try {
    pa = (await aktiveEmner()).length > 0;
  } catch {
    // Ukjend tilstand visast som av; sida sjølv fortel kva som gjeld.
  }
  const tekst = t(pa ? 'index.varsler_pa' : 'index.varsler_av');
  const svg = pa ? VARSEL_BJELLE_PA_SVG : VARSEL_BJELLE_AV_SVG;
  knapp.innerHTML = svg;
  const menyIkon = document.getElementById('varsler-meny-ikon');
  if (menyIkon) menyIkon.innerHTML = svg;
  knapp.title = tekst;
  knapp.setAttribute('aria-label', tekst);
}

/**
 * Hent AO-lokaliteter på nytt for den posisjonen vi allerede har, med en ny
 * søkeradius. Trigges når brukeren slipper radius-slideren.
 *
 * Gjenbruker bevisst den kjente posisjonen i stedet for å trykke
 * «Hent lokasjoner»-knappen på nytt: et nytt GPS-oppslag tar sekunder og ville
 * gjort en ren radiusjustering unødig treg. Radius-raden vises uansett først
 * etter at et søk har gitt treff (se updateLocationTuningVisibility), så en
 * posisjon finnes alltid når slideren er synlig.
 *
 * Radiusen fanges i en lokal variabel FØR kallet, slik at en ny dragning mens
 * dette kallet pågår ikke feilmerker resultatet med feil radius i
 * handlePositionUpdate() sin ferskhets-sjekk — samme mønster som
 * initCreateSite() sin re-henting.
 */
let radiusHentSeq = 0;

async function hentLokaliteterForRadius(radiusMeters) {
  const pos = appState.currentPosition;
  if (!pos || typeof pos.lat !== 'number' || typeof pos.lon !== 'number') return;

  const seq = ++radiusHentSeq;
  setLocationStatus(dom.locDot, dom.locText, 'pending', t('main.fetching_sites_radius', { radius: formatRadius(radiusMeters) }));

  let sites = [];
  try {
    const res = await fetchLocationsWithNetworkMode(pos.lat, pos.lon, radiusMeters, {
      ensureTokens: ensureAoPrivateSites,
      fetchOnline: fetchAoSites,
      persistOpportunistic: true,
    });
    sites = res.sites;
  } catch (e) {
    // Eksterne AO-feil degraderes stille, som ellers i appen.
    // handlePositionUpdate beholder en allerede god liste ved tomt svar.
    console.warn('Feil ved henting av AO-lokaliteter for ny radius', e);
    sites = [];
  }

  // Et eldre, tregere kall som kommer tilbake etter en nyere dragning skal
  // ikke overskrive det ferskere resultatet — og skal heller ikke stoppe
  // pulsen på statusprikken mens det nyere kallet fortsatt pågår.
  if (seq !== radiusHentSeq) return;

  handlePositionUpdate(pos, sites, radiusMeters);

  // handlePositionUpdate rører ikke statuslinja (location.js eier den
  // ellers), så pulsen må stoppes her — uten dette ble «Henter lokaliteter
  // …» stående for alltid etter en radiusjustering.
  setLocationStatus(dom.locDot, dom.locText, 'ok', t('main.sites_within_radius', { radius: formatRadius(radiusMeters) }));
}

/**
 * «Radius» og «Sortering» styrer lista over AO-lokaliteter fra GPS-søket.
 * Før det første søket finnes ingen slik liste — da er de to radene tuning av
 * noe usynlig på det aller første skjermbildet en ny bruker ser («sortering»
 * av hva?). De vises derfor først når det faktisk ligger forslag å styre.
 *
 * Flagget er bevisst enveis: radene blir stående resten av økta etter første
 * treff. Uten det ville de blinke bort hver gang et AO-kall kom tomt tilbake
 * (forbigående feil, eller brukeren snevret inn radiusen for mye) — og da
 * ville nettopp radius-slideren brukeren trenger for å rette opp forsvinne i
 * samme øyeblikk som den ble nødvendig.
 */
let harHattLokalitetsforslag = false;

function updateLocationTuningVisibility() {
  if (appState.currentAoSites && appState.currentAoSites.length) {
    harHattLokalitetsforslag = true;
  }
  const radiusRow = document.getElementById('radius-row');
  const sortRow = document.getElementById('loc-sort-row');
  // I etterregistrering er GPS-søket skrudd av helt (se updateModeUI), så det
  // finnes ingen posisjonsbasert liste å verken avgrense eller sortere.
  const vis = harHattLokalitetsforslag && !erEtterregistreringsmodus();
  if (radiusRow) radiusRow.style.display = vis ? 'flex' : 'none';
  if (sortRow) sortRow.style.display = vis ? 'flex' : 'none';
}

/**
 * Oppdater UI for modus-pill (Felt vs Etterregistrering)
 */
function updateModeUI() {
  const modePill = document.getElementById('mode-pill');
  // Kun teksten byttes — bytte-ikonet i pillen er statisk markup og skal
  // overleve modusskiftet.
  const modePillText = document.getElementById('mode-pill-text');
  const datetimeFields = document.getElementById('datetime-fields');
  const obsDateInput = document.getElementById('obs-date');
  const obsTimeInput = document.getElementById('obs-time');

  // GPS-relaterte rader
  const locStatusRow = document.getElementById('loc-status-row');
  const gpsControlsRow = document.getElementById('gps-controls-row');
  const aoSitesDropdown = document.getElementById('ao-sites-dropdown');
  const mapBtnLabel = document.getElementById('loc-map-btn-label');
  const locBtnEl = document.getElementById('loc-btn');
  const locMapBtnEl = document.getElementById('loc-map-btn');

  if (!modePill || !datetimeFields) return;

  const isAfterMode = localStorage.getItem('afterRegistrationMode') === '1';
  document.body?.classList.toggle('felt-after-mode', isAfterMode);
  modePill.title = t('main.mode_pill.title');

  if (isAfterMode) {
    if (modePillText) modePillText.textContent = t('main.mode.after');
    modePill.className = 'pill mode-pill after-mode';
    modePill.setAttribute('aria-label', t('main.mode_pill.aria_after'));
    datetimeFields.style.display = 'block';

    // Skjul GPS-relaterte rader. Knapperaden beholdes derimot SYNLIG for
    // kartknappens skyld: å finne riktig AO-lokalitet på kartet er like
    // nyttig når man etterregistrerer hjemme som ute i felt (etterspurt av
    // betatester). Kun selve «Hent lokasjoner»-knappen og statuslinja skjules —
    // GPS-posisjonen er uinteressant i seg selv her, den hentes kun i
    // bakgrunnen når kartknappen faktisk trykkes (se klikk-handleren).
    if (locStatusRow) locStatusRow.style.display = 'none';
    if (gpsControlsRow) gpsControlsRow.style.display = 'flex';
    if (locBtnEl) locBtnEl.style.display = 'none';
    if (locMapBtnEl) locMapBtnEl.style.display = '';
    // Etterregistrering: «Hent lokasjoner» er skjult, så raden har plass til den
    // lange, mest forklarende varianten.
    if (mapBtnLabel) {
      mapBtnLabel.style.display = 'inline-block';
      mapBtnLabel.textContent = t('main.mode_pill.map_select');
    }
    if (aoSitesDropdown) aoSitesDropdown.style.display = 'none';

    // Sett dagens dato som default
    const today = new Date();
    const yyyy = today.getFullYear();
    const mm = String(today.getMonth() + 1).padStart(2, '0');
    const dd = String(today.getDate()).padStart(2, '0');
    if (obsDateInput) obsDateInput.value = `${yyyy}-${mm}-${dd}`;
    if (obsTimeInput) obsTimeInput.value = ''; // Ingen tid som default
    const obsTimeToInput = document.getElementById('obs-time-to');
    if (obsTimeToInput) obsTimeToInput.value = ''; // Clear "til"-tid
  } else {
    if (modePillText) modePillText.textContent = t('main.mode.field');
    modePill.className = 'pill mode-pill field-mode';
    modePill.setAttribute('aria-label', t('main.mode_pill.aria_field'));
    datetimeFields.style.display = 'none';

    // Vis GPS-relaterte rader
    if (locStatusRow) locStatusRow.style.display = 'flex';
    if (gpsControlsRow) gpsControlsRow.style.display = 'flex';
    // Tilbakestill det etterregistreringsmodus skrudde av over. 'flex' er
    // verdien knappen har i HTML-en — tom streng ville fjernet inline-stilen
    // og gitt knappen en annen intern layout enn resten av raden.
    if (locBtnEl) locBtnEl.style.display = 'flex';
    // Feltmodus: knappen var tidligere et bart 🗺️ uten tekst, selv om kart er
    // den ene av to hovedveier til en lokalitet. Kort etikett i stedet for
    // ingen — «Velg fra kart» får ikke plass ved siden av «Hent lokasjoner» og ➕ på
    // en 430 px-skjerm.
    if (mapBtnLabel) {
      mapBtnLabel.style.display = 'inline-block';
      mapBtnLabel.textContent = 'Kart';
    }
    // aoSitesDropdown styres av egen logikk
  }

  // Radius/Sortering har sin egen betingelse (finnes det forslag i det hele
  // tatt?) på toppen av modusen — begge deler avgjøres ett sted.
  updateLocationTuningVisibility();
}

/**
 * Setup modus-toggle event listener
 */
function setupModeToggle() {
  const modePill = document.getElementById('mode-pill');
  if (!modePill) return;

  modePill.addEventListener('click', () => {
    const current = localStorage.getItem('afterRegistrationMode') === '1';
    if (current) {
      localStorage.removeItem('afterRegistrationMode');
    } else {
      localStorage.setItem('afterRegistrationMode', '1');
    }
    updateModeUI();
  });
}

/**
 * Oppdater UI for 3-veis nettverksvelger (Online / Hybrid / Offline) øverst i hovedgrensesnittet
 * samt deaktivering av funksjoner som krever nettverk (Fellestur, Tidligere sendt, Mine delinger).
 */
export function updateOfflineModeUI() {
  const toggleBtn = document.getElementById('offline-mode-toggle');
  const toggleText = document.getElementById('offline-mode-toggle-text');

  const mode = getNetworkMode();
  const offline = mode === 'offline';

  if (toggleBtn) {
    toggleBtn.dataset.networkMode = mode;

    if (offline) {
      if (toggleText) toggleText.textContent = 'Offline';
      toggleBtn.className = 'pill offline-toggle-pill is-offline';
      toggleBtn.setAttribute('aria-pressed', 'true');
      toggleBtn.setAttribute('aria-label', t('main.network.offline_aria'));
      toggleBtn.title = t('main.network.offline_title');
    } else if (mode === 'hybrid') {
      if (toggleText) toggleText.textContent = 'Hybrid';
      toggleBtn.className = 'pill offline-toggle-pill is-hybrid';
      toggleBtn.setAttribute('aria-pressed', 'mixed');
      toggleBtn.setAttribute('aria-label', t('main.network.hybrid_aria'));
      toggleBtn.title = t('main.network.hybrid_title');
    } else {
      if (toggleText) toggleText.textContent = 'Online';
      toggleBtn.className = 'pill offline-toggle-pill is-online';
      toggleBtn.setAttribute('aria-pressed', 'false');
      toggleBtn.setAttribute('aria-label', t('main.network.online_aria'));
      toggleBtn.title = t('main.network.online_title');
    }
  }

  // Deaktiver "Fellestur", "Tidligere sendt", "Mine delinger" og
  // "Artsobservasjoner" i offline-modus — alle fire krever nettverk mot AO
  const fellesturBtn = document.getElementById('fellestur-header-btn');
  const sendtBtn = document.getElementById('tidligere-sendt-link');
  const delingerBtn = document.getElementById('mine-delinger-link');
  const artsobservasjonerBtn = document.getElementById('artsobservasjoner-nav-btn');

  [
    { el: fellesturBtn, navn: t('main.nav.fellestur') },
    { el: sendtBtn, navn: t('main.nav.sendt') },
    { el: delingerBtn, navn: t('main.nav.delinger') },
    { el: artsobservasjonerBtn, navn: t('main.nav.artsobservasjoner') },
  ].forEach(({ el, navn }) => {
    if (!el) return;
    el.classList.toggle('is-offline-disabled', offline);
    el.setAttribute('aria-disabled', offline ? 'true' : 'false');
    if (offline) {
      el.title = t('main.nav.unavailable_offline_title', { navn });
    } else {
      el.removeAttribute('title');
    }
  });
}

/**
 * Avskjær klikk på nettverksavhengige knapper/lenker mens appen er i offline-modus
 * og vis dialogen "Ikke tilgjengelig i offline-modus!".
 */
function setupOfflineDisabledInterceptors() {
  // `onAllowed` kjører i stedet for elementets egen standardoppførsel når
  // IKKE offline — brukt av Artsobservasjoner-knappen under, som er en
  // <button> uten href og derfor ikke har noen standardnavigasjon å falle
  // tilbake på i det hele tatt.
  const intercept = (el, navn, onAllowed) => {
    if (!el) return;
    el.addEventListener('click', (e) => {
      if (isOfflineMode()) {
        e.preventDefault();
        e.stopPropagation();
        showOfflineNotAvailableDialog(
          t('main.offline_dialog.title'),
          t('main.offline_dialog.body', { navn })
        );
      } else if (onAllowed) {
        onAllowed();
      }
    });
  };

  intercept(document.getElementById('fellestur-header-btn'), t('main.nav.fellestur'));
  intercept(document.getElementById('tidligere-sendt-link'), t('main.nav.sendt'));
  intercept(document.getElementById('mine-delinger-link'), t('main.nav.delinger'));
  intercept(document.getElementById('artsobservasjoner-nav-btn'), t('main.nav.artsobservasjoner'), () => {
    location.href = '/artsobservasjoner.html';
  });
}

/**
 * Setup 3-veis nettverksvelger (Online -> Hybrid -> Offline -> Online)
 */
function setupOfflineModeToggle() {
  const toggleBtn = document.getElementById('offline-mode-toggle');
  if (!toggleBtn) return;

  toggleBtn.addEventListener('click', async () => {
    const nextMode = cycleNetworkMode();
    updateOfflineModeUI();

    if (nextMode === 'offline') {
      try {
        const offlineSites = await getAllOfflineLocations();
        if (offlineSites.length > 0) {
          appState.unfilteredAoSites = offlineSites;
          appState.currentAoSites = setAoSiteSuggestions(
            offlineSites,
            appState.currentPosition,
            erEtterregistreringsmodus() ? null : dom.aoSitesDropdown,
            dom.aoSitesEl,
            dom.placeInput,
            makeSetCurrentPlaceAndUpdate(),
            appState.currentAoSizeMeters,
            appState.locationSortMode,
            skalKunVisaPrivateLokalitetar()
          );
          updateLocationTuningVisibility();
        }
        showToast(t('main.offline_mode_activated', { count: offlineSites.length }), {
          raw: true,
          duration: MODE_SPLASH_DURATION_MS,
        });
      } catch (e) {
        console.warn('Kunne ikke laste offline-lokaliteter:', e);
        showToast('📴 Offline-modus aktivert', {
          raw: true,
          duration: MODE_SPLASH_DURATION_MS,
        });
      }
    } else if (nextMode === 'hybrid') {
      try {
        const offlineSites = await getAllOfflineLocations();
        if ((!appState.currentAoSites || !appState.currentAoSites.length) && offlineSites.length > 0) {
          appState.unfilteredAoSites = offlineSites;
          appState.currentAoSites = setAoSiteSuggestions(
            offlineSites,
            appState.currentPosition,
            erEtterregistreringsmodus() ? null : dom.aoSitesDropdown,
            dom.aoSitesEl,
            dom.placeInput,
            makeSetCurrentPlaceAndUpdate(),
            appState.currentAoSizeMeters,
            appState.locationSortMode,
            skalKunVisaPrivateLokalitetar()
          );
          updateLocationTuningVisibility();
        }
      } catch (_) {
        // Ignorer
      }
      showToast(t('main.hybrid_mode_activated'), {
        raw: true,
        duration: MODE_SPLASH_DURATION_MS,
      });
    } else {
      showToast('🌐 Online-modus aktivert', {
        raw: true,
        duration: MODE_SPLASH_DURATION_MS,
      });
    }
  });
}

// Synkroniser knappen umiddelbart ved modul-evaluering (før DOMContentLoaded)
updateOfflineModeUI();
// Statisk data-i18n-markup i index.html (nav-lenker, modaler, placeholders) -
// må kjøres selv ved første lasting, ikke bare ved et senere språkbytte.
applyTranslations();

// De elementene over som er EGEN-styrt av app-tilstand i tillegg til språk
// (AO-badge, modus-pille, nettverksmodus-knapp, kart-knapp) eies av sine egne
// oppdateringsfunksjoner (allerede t()-baserte) - data-i18n ville kjempet med
// dem om state endret seg mens siden stod i et annet språk. Kjør dem på nytt
// her i stedet, slik at et språkbytte også oppdaterer DEM riktig.
document.addEventListener('i18n:language-changed', () => {
  updateAoDirectVisibility();
  updateModeUI();
  updateOfflineModeUI();
  updateMapBtnVisibility();
  updateSectionStates(appState, dom);
  oppdaterPrivatLokalitetVarsel();
  if (String(appState.selectedSpeciesGroup || '8') !== '8' && appState.groupLists) {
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
      activity: dom.activitySelect?.value || '',
      age: dom.ageSelect?.value || '',
      gender: dom.genderSelect?.value || '',
      unit: dom.unitSelect?.value || '',
      discoveryMethod: dom.discoveryMethodSelect?.value || '',
      allowDefaultSelected: false,
    });
  } else {
    oppdaterFugleAktivitetsOversettelser();
  }
  renderActivityPills(
    dom,
    commitFromActivity,
    appState.selectedSpeciesGroup || '8',
    appState.groupMeta?.defaultPills || null
  );
  if (appState.selectedSpecies && dom.input && dom.input.value.trim()) {
    dom.input.value = speciesDisplayName(appState.selectedSpecies) || appState.selectedSpecies.taxonName || '';
  }
  if (Array.isArray(appState.currentResults) && appState.currentResults.length > 0) {
    renderResults(appState, dom);
  }
  doRenderObservations();
});

// Gjenopprettet fra bfcache (tilbake-knappen) eller vanlig navigasjon —
// les innlogging og nettverksmodus på nytt så badge og modusvelger aldri er utdatert.
window.addEventListener('pageshow', (e) => {
  try {
    const hand = localStorage.getItem('ao_hand_v1') === 'left' ? 'left' : 'right';
    document.body.dataset.hand = hand;
  } catch (_) {}
  applyTranslations();
  updateSectionStates(appState, dom);
  renderAoDirectVisibility();
  updateOfflineModeUI();
  if (e?.persisted) {
    loadState();
    doRenderObservations();
    if (hentAktivFellestur()) {
      startFellesturPollingHvisAktiv();
    } else {
      fellesturAvsluttetAv = null;
      fellesturAvsluttetTs = null;
      stopFellesturPolling();
    }
  }
  updateFellesturBanner();
  oppdaterUtloptKartVarsel();
  feltApi?.syncAll?.();
  syncNetworkModeToServiceWorker(getNetworkMode()).catch(() => {});
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    renderAoDirectVisibility();
    updateFellesturBanner();
    oppdaterUtloptKartVarsel();
    feltApi?.syncAll?.();
  }
});

window.addEventListener('network_mode_changed', () => {
  updateOfflineModeUI();
  oppdaterUtloptKartVarsel({ runCleanup: true });
});

window.addEventListener('online', () => {
  oppdaterUtloptKartVarsel({ runCleanup: true });
});

window.addEventListener('storage', (e) => {
  if (!e || !e.key || ['ao_username', 'ao_tokens'].includes(e.key)) {
    renderAoDirectVisibility();
  }
  if (!e || !e.key || e.key === 'network_mode_v1' || e.key === 'offline_mode_v1') {
    updateOfflineModeUI();
  }
  if (!e || !e.key || e.key === 'aktivFellestur_v1') {
    loadState();
    doRenderObservations();
    updateFellesturBanner();
    if (hentAktivFellestur()) {
      startFellesturPollingHvisAktiv();
    } else {
      fellesturAvsluttetAv = null;
      fellesturAvsluttetTs = null;
      stopFellesturPolling();
    }
    feltApi?.syncAll?.();
  }
});

window.addEventListener('DOMContentLoaded', () => {
  // Service Worker registreres og synkroniseres av offline-db.js (samme URL på alle sider)
  syncNetworkModeToServiceWorker(getNetworkMode()).catch(() => {});

  updateSubtaxaCheckboxState();
  const initKlar = init();
  const ferdigMedOppstart = () => {
    updateMapBtnVisibility();
    updateModeUI();
    setupModeToggle();
    updateOfflineModeUI();
    setupOfflineModeToggle();
    setupOfflineDisabledInterceptors();
    updateAoDirectVisibility();
    oppdaterUtloptKartVarsel({ runCleanup: true });
    setupFellesturBanner();
    const urlParams = new URLSearchParams(window.location.search);
    const shouldOpenList = urlParams.get('open') === 'list';
    const autoOpenSearch = !shouldOpenList && Boolean(appState.pendingMapLocationOpenSearch);
    delete appState.pendingMapLocationOpenSearch;
    feltApi = initFeltLayout(appState, dom, callbacks, { autoOpenSearch });
    updateFellesturBanner();
    if (shouldOpenList) {
      const requestedTab = urlParams.get('tab');
      urlParams.delete('open');
      urlParams.delete('tab');
      const nextSearch = urlParams.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
      try { window.history.replaceState(null, '', nextUrl); } catch (_) {}
      feltApi?.openListSheet?.({ forceOpen: true, tab: requestedTab });
    }
    // Sjekk alltid på nytt om det ligg usende funn hjå AO kvar gong «Liste / Send» blir opna.
    document.addEventListener('felt:sheet-opened', (e) => {
      const kind = e?.detail?.kind;
      if (kind === 'list' || kind === 'send') {
        oppdaterAoKoHint(dom, { force: true });
      }
    });

  const TOUR_LOCAL_KEYS = [
    'fugleobservasjoner_v1',
    'current_place_v1',
    'current_private_place_v1',
    'ao_last_known_position_v1',
    'activityPills_v1',
    'ao_felt_act_row1_v1_8',
  ];
  const DEFAULT_TOUR_PILLS = [
    { label: 'Stasjonær', value: '23' },
    { label: 'Rastende', value: '22' },
    { label: 'Overflygende', value: '24' },
    { label: 'Næringssøkende', value: '25' },
    { label: 'Trekkende', value: '32' },
    { label: 'Sang/spill', value: '52' },
  ];
  const DEMO_BIRD_SPECIES = [
    { taxonId: 4374, taxonName: 'Parus major', norwegianName: 'Kjøttmeis', nameNob: 'Kjøttmeis', nameNno: 'Kjøttmeis', count: 3, activity: 'Stasjonær' },
    { taxonId: 4373, taxonName: 'Cyanistes caeruleus', norwegianName: 'Blåmeis', nameNob: 'Blåmeis', nameNno: 'Blåmeis', count: 2, activity: 'Næringssøkende' },
    { taxonId: 4221, taxonName: 'Turdus merula', norwegianName: 'Svarttrost', nameNob: 'Svarttrost', nameNno: 'Svarttrast', count: 2, activity: 'Sang/spill' },
    { taxonId: 4202, taxonName: 'Erithacus rubecula', norwegianName: 'Rødstrupe', nameNob: 'Rødstrupe', nameNno: 'Raudstrupe', count: 1, activity: 'Sang/spill' },
    { taxonId: 4474, taxonName: 'Fringilla coelebs', norwegianName: 'Bokfink', nameNob: 'Bokfink', nameNno: 'Bokfink', count: 4, activity: 'Sang/spill' },
    { taxonId: 4477, taxonName: 'Chloris chloris', norwegianName: 'Grønnfink', nameNob: 'Grønnfink', nameNno: 'Grønfink', count: 2, activity: 'Rastende' },
    { taxonId: 4494, taxonName: 'Pyrrhula pyrrhula', norwegianName: 'Dompap', nameNob: 'Dompap', nameNno: 'Dompap', count: 2, activity: 'Stasjonær' },
    { taxonId: 4467, taxonName: 'Passer domesticus', norwegianName: 'Gråspurv', nameNob: 'Gråspurv', nameNno: 'Gråsporv', count: 6, activity: 'Næringssøkende' },
    { taxonId: 4468, taxonName: 'Passer montanus', norwegianName: 'Pilfink', nameNob: 'Pilfink', nameNno: 'Pilfink', count: 3, activity: 'Stasjonær' },
    { taxonId: 4445, taxonName: 'Pica pica', norwegianName: 'Skjære', nameNob: 'Skjære', nameNno: 'Skjor', count: 2, activity: 'Stasjonær' },
    { taxonId: 4451, taxonName: 'Corvus cornix', norwegianName: 'Kråke', nameNob: 'Kråke', nameNno: 'Kråke', count: 4, activity: 'Overflygende' },
    { taxonId: 3926, taxonName: 'Chroicocephalus ridibundus', norwegianName: 'Hettemåke', nameNob: 'Hettemåke', nameNno: 'Hettemåse', count: 14, activity: 'Rastende' },
    { taxonId: 3930, taxonName: 'Larus canus', norwegianName: 'Fiskemåke', nameNob: 'Fiskemåke', nameNno: 'Fiskemåse', count: 5, activity: 'Overflygende' },
    { taxonId: 3630, taxonName: 'Anas platyrhynchos', norwegianName: 'Stokkand', nameNob: 'Stokkand', nameNno: 'Stokkand', count: 8, activity: 'Rastende' },
    { taxonId: 3643, taxonName: 'Aythya fuligula', norwegianName: 'Toppand', nameNob: 'Toppand', nameNno: 'Toppand', count: 3, activity: 'Næringssøkende' },
    { taxonId: 3610, taxonName: 'Cygnus olor', norwegianName: 'Knoppsvane', nameNob: 'Knoppsvane', nameNno: 'Knoppsvane', count: 2, activity: 'Stasjonær' },
    { taxonId: 3683, taxonName: 'Ardea cinerea', norwegianName: 'Gråhegre', nameNob: 'Gråhegre', nameNno: 'Gråhegre', count: 1, activity: 'Rastende' },
    { taxonId: 4050, taxonName: 'Dendrocopos major', norwegianName: 'Flaggspett', nameNob: 'Flaggspett', nameNno: 'Flaggspett', count: 1, activity: 'Næringssøkende' },
    { taxonId: 4388, taxonName: 'Sitta europaea', norwegianName: 'Spettmeis', nameNob: 'Spettmeis', nameNno: 'Spettmeis', count: 1, activity: 'Stasjonær' },
    { taxonId: 4193, taxonName: 'Troglodytes troglodytes', norwegianName: 'Gjerdesmett', nameNob: 'Gjerdesmett', nameNno: 'Gjerdesmett', count: 1, activity: 'Sang/spill' },
  ];

  let tourSnapshot = null;
  let pendingSiteLoadListener = null;

  function clearPendingSiteLoadListener() {
    if (pendingSiteLoadListener) {
      document.removeEventListener('felt:mini-map-sites-loaded', pendingSiteLoadListener);
      pendingSiteLoadListener = null;
    }
  }

  const tourAdapter = {
    backupUserState() {
      if (tourSnapshot) return;
      const lsBackup = {};
      TOUR_LOCAL_KEYS.forEach((k) => {
        try {
          lsBackup[k] = localStorage.getItem(k);
        } catch (_) {
          lsBackup[k] = null;
        }
      });
      let extraSnapshot = null;
      try {
        extraSnapshot = {
          comment: dom.extraComment?.value || '',
          privateComment: dom.extraPrivateComment?.value || '',
          hideUntil: dom.extraHideUntil?.value || '',
          uncertain: Boolean(dom.extraUncertain?.checked),
          notSpontaneous: Boolean(dom.extraNotSpontaneous?.checked),
          interesting: Boolean(dom.extraInteresting?.checked),
          notRefound: Boolean(dom.extraNotRefound?.checked),
          notFound: Boolean(dom.extraNotFound?.checked),
          secondhand: Boolean(dom.extraSecondhand?.checked),
          project: document.getElementById('extra-project')?.value || '',
        };
      } catch (_) {}
      tourSnapshot = {
        lsBackup,
        observations: JSON.parse(JSON.stringify(appState.observations || [])),
        currentPlaceName: appState.currentPlaceName || '',
        currentPlaceId: appState.currentPlaceId ?? null,
        currentPlaceCoords: appState.currentPlaceCoords ? JSON.parse(JSON.stringify(appState.currentPlaceCoords)) : null,
        placeInputValue: dom.placeInput?.value || '',
        placeAutofilled: dom.placeInput?.dataset?.autofilled || 'false',
        currentPosition: appState.currentPosition ? JSON.parse(JSON.stringify(appState.currentPosition)) : null,
        currentAoSites: appState.currentAoSites ? JSON.parse(JSON.stringify(appState.currentAoSites)) : [],
        unfilteredAoSites: appState.unfilteredAoSites ? JSON.parse(JSON.stringify(appState.unfilteredAoSites)) : [],
        lastBboxSites: appState.lastBboxSites ? JSON.parse(JSON.stringify(appState.lastBboxSites)) : null,
        selectedSpecies: appState.selectedSpecies ? JSON.parse(JSON.stringify(appState.selectedSpecies)) : null,
        searchValue: dom.input?.value || '',
        countValue: dom.countInput?.value || '1',
        extraSnapshot,
      };
    },
    restoreUserState() {
      clearPendingSiteLoadListener();
      const snap = tourSnapshot;
      if (!snap) return;
      tourSnapshot = null;

      try {
        document.getElementById('clear-observations-confirm-modal')?.remove();
        const extraModal = document.getElementById('extra-fields-modal');
        if (extraModal) extraModal.style.display = 'none';
        feltApi?.exitPillReorderMode?.();
        feltApi?.setMiniMapSitesLoading?.(false);
        feltApi?.closeSheet();
        feltApi?.closeKeyboard();
      } catch (_) {}

      Object.entries(snap.lsBackup).forEach(([k, v]) => {
        try {
          if (v === null) localStorage.removeItem(k);
          else localStorage.setItem(k, v);
        } catch (_) {}
      });

      appState.observations.splice(0, appState.observations.length, ...(snap.observations || []));
      appState.currentPlaceName = snap.currentPlaceName;
      appState.currentPlaceId = snap.currentPlaceId;
      appState.currentPlaceCoords = snap.currentPlaceCoords;
      appState.currentPosition = snap.currentPosition;
      appState.currentAoSites = snap.currentAoSites;
      appState.unfilteredAoSites = snap.unfilteredAoSites;
      appState.lastBboxSites = snap.lastBboxSites;
      appState.selectedSpecies = snap.selectedSpecies;

      if (dom.placeInput) {
        dom.placeInput.value = snap.placeInputValue;
        dom.placeInput.dataset.autofilled = snap.placeAutofilled;
      }
      if (dom.input) {
        dom.input.value = snap.searchValue;
        dom.input.classList.toggle('species-selected', Boolean(snap.selectedSpecies));
      }
      if (dom.countInput) dom.countInput.value = snap.countValue;

      if (snap.extraSnapshot) {
        if (dom.extraComment) dom.extraComment.value = snap.extraSnapshot.comment;
        if (dom.extraPrivateComment) dom.extraPrivateComment.value = snap.extraSnapshot.privateComment;
        if (dom.extraHideUntil) dom.extraHideUntil.value = snap.extraSnapshot.hideUntil;
        if (dom.extraUncertain) dom.extraUncertain.checked = snap.extraSnapshot.uncertain;
        if (dom.extraNotSpontaneous) dom.extraNotSpontaneous.checked = snap.extraSnapshot.notSpontaneous;
        if (dom.extraInteresting) dom.extraInteresting.checked = snap.extraSnapshot.interesting;
        if (dom.extraNotRefound) dom.extraNotRefound.checked = snap.extraSnapshot.notRefound;
        if (dom.extraNotFound) dom.extraNotFound.checked = snap.extraSnapshot.notFound;
        if (dom.extraSecondhand) dom.extraSecondhand.checked = snap.extraSnapshot.secondhand;
        const projEl = document.getElementById('extra-project');
        if (projEl) projEl.value = snap.extraSnapshot.project;
        document.dispatchEvent(new CustomEvent('obs:extra-felt-nullstilt'));
      }

      if (appState.currentPlaceName) {
        collapseLocation();
      } else {
        const locPinned = document.getElementById('loc-pinned');
        if (locPinned) locPinned.style.display = 'none';
      }

      doRenderObservations();
      updateSectionStates(appState, dom);
      feltApi?.syncActivityUI?.();
      feltApi?.syncAll();
      feltApi?.syncMiniMap({ forceCenter: true });
    },
    ensureDemoSitesAroundPosition({ force = false } = {}) {
      if (!force && appState.currentAoSites && appState.currentAoSites.length > 0) return;
      const base = (appState.currentPosition && Number.isFinite(appState.currentPosition.lat) && Number.isFinite(appState.currentPosition.lon))
        ? appState.currentPosition
        : { lat: 59.892, lon: 10.829 };
      const demoSites = [
        { id: -9001, name: 'Østensjøvannet (demo)', lat: base.lat + 0.0012, lon: base.lon + 0.0014, isPrivate: false },
        { id: -9002, name: 'Bølerbekken (demo)', lat: base.lat - 0.0014, lon: base.lon + 0.0020, isPrivate: false },
        { id: -9003, name: 'Abildsø gård (demo)', lat: base.lat + 0.0019, lon: base.lon - 0.0017, isPrivate: false },
        { id: -9004, name: 'Oppsaldammen (demo)', lat: base.lat - 0.0010, lon: base.lon - 0.0024, isPrivate: false },
      ];
      appState.unfilteredAoSites = demoSites;
      appState.currentAoSites = setAoSiteSuggestions(
        demoSites,
        base,
        dom.aoSitesDropdown,
        dom.aoSitesEl,
        dom.placeInput,
        makeSetCurrentPlaceAndUpdate(),
        appState.currentAoSizeMeters || 1000,
        appState.locationSortMode || 'standard',
        skalKunVisaPrivateLokalitetar(),
      );
      document.dispatchEvent(new CustomEvent('lokalitet:posisjon-oppdatert'));
      feltApi?.syncMiniMap({ forceCenter: true });
    },
    applyDemoPosition() {
      const demoPos = { lat: 59.892, lon: 10.829, accuracy: 25, isFallback: false };
      appState.currentPosition = demoPos;
      saveLastKnownPosition(demoPos);
      if (typeof feltApi?.loadDemoMiniMapSites === 'function') {
        feltApi.loadDemoMiniMapSites(() => this.ensureDemoSitesAroundPosition({ force: true }));
      } else {
        this.ensureDemoSitesAroundPosition({ force: true });
      }
      document.dispatchEvent(new CustomEvent('lokalitet:posisjon-oppdatert'));
      feltApi?.syncMiniMap({ forceCenter: true });
    },
    prepareSiteStep() {
      clearPendingSiteLoadListener();
      feltApi?.closeSheet();
      feltApi?.closeKeyboard();
      appState.currentPlaceName = '';
      appState.currentPlaceId = null;
      appState.currentPlaceCoords = null;
      clearCurrentPlace();
      if (dom.placeInput) {
        dom.placeInput.value = '';
        dom.placeInput.dataset.autofilled = 'false';
      }
      const locPinned = document.getElementById('loc-pinned');
      if (locPinned) locPinned.style.display = 'none';
      updateSectionStates(appState, dom);
      feltApi?.syncAll();
      feltApi?.syncMiniMap({ forceCenter: true });
      if (feltApi?.isMiniMapLoadingSites?.()) {
        pendingSiteLoadListener = () => {
          clearPendingSiteLoadListener();
          if (!appState.currentAoSites || appState.currentAoSites.length === 0) {
            this.ensureDemoSitesAroundPosition();
          }
        };
        document.addEventListener('felt:mini-map-sites-loaded', pendingSiteLoadListener);
      } else if (!appState.currentAoSites || appState.currentAoSites.length === 0) {
        this.ensureDemoSitesAroundPosition();
      }
    },
    ensureDemoLocationSelected() {
      if (appState.currentPlaceName) return;
      this.ensureDemoSitesAroundPosition();
      const firstSite = (appState.currentAoSites && appState.currentAoSites[0]) || { id: -9001, name: 'Østensjøvannet (demo)', lat: 59.892, lon: 10.829 };
      appState.currentPlaceName = firstSite.name;
      appState.currentPlaceId = firstSite.id;
      appState.currentPlaceCoords = { lat: firstSite.lat, lon: firstSite.lon, isPrivate: false };
      saveCurrentPlace(firstSite.name, firstSite.id, appState.currentPlaceCoords);
      if (dom.placeInput) {
        dom.placeInput.value = firstSite.name;
        dom.placeInput.dataset.autofilled = 'true';
      }
      collapseLocation();
      updateSectionStates(appState, dom);
      feltApi?.syncAll?.();
    },
    prepareSpeciesStep({ preserveIfCompleted = false } = {}) {
      feltApi?.closeSheet?.();
      this.ensureDemoLocationSelected();
      if (!preserveIfCompleted) {
        feltApi?.closeKeyboard?.();
        appState.selectedSpecies = null;
        appState.currentResults = [];
        appState.activeIndex = -1;
        if (dom.input) {
          dom.input.value = '';
          dom.input.classList.remove('species-selected', 'is-marked');
          delete dom.input.dataset.pendingClear;
        }
        if (dom.resultsEl) {
          dom.resultsEl.innerHTML = '';
          dom.resultsEl.style.display = '';
        }
        if (dom.resultCount) {
          dom.resultCount.textContent = '0 treff';
        }
        updateSectionStates(appState, dom);
        feltApi?.syncAll?.();
      }
    },
    hasSelectedSpecies() {
      return Boolean(appState.selectedSpecies);
    },
    ensureSixPillsForStep6() {
      this.ensureDemoLocationSelected();
      const current = loadActivityPills('8');
      if (!Array.isArray(current) || current.length < 6) {
        saveActivityPills(DEFAULT_TOUR_PILLS, '8');
      }
      try {
        localStorage.removeItem('ao_felt_act_row1_v1_8');
      } catch (_) {}
      feltApi?.syncActivityUI?.();
    },
    ensureDemoSpeciesSelected() {
      feltApi?.closeKeyboard();
      this.ensureDemoLocationSelected();
      if (!appState.selectedSpecies) {
        appState.selectedSpecies = {
          taxonId: 4374,
          taxonName: 'Parus major',
          norwegianName: 'Kjøttmeis',
          nameNob: 'Kjøttmeis',
          nameNno: 'Kjøttmeis',
          speciesGroupId: '8',
        };
        if (dom.input) {
          dom.input.value = speciesDisplayName(appState.selectedSpecies);
          dom.input.classList.add('species-selected');
        }
      }
      if (dom.countInput && !dom.countInput.value.trim()) {
        dom.countInput.value = '1';
      }
      updateSectionStates(appState, dom);
      feltApi?.syncAll();
    },
    prepareRegisterObsStep() {
      feltApi?.exitPillReorderMode?.();
      this.ensureDemoSpeciesSelected();
    },
    populateDemoObservations20() {
      const placeName = appState.currentPlaceName || 'Østensjøvannet (demo)';
      const placeId = appState.currentPlaceId ?? -9001;
      const now = Date.now();
      const demoList = DEMO_BIRD_SPECIES.map((sp, i) => ({
        id: `tour-demo-${i + 1}`,
        placeName,
        placeId,
        timestamp: new Date(now - (19 - i) * 60000).toISOString(),
        speciesGroupId: '8',
        species: {
          taxonId: sp.taxonId,
          taxonName: sp.taxonName,
          norwegianName: sp.norwegianName,
          nameNob: sp.nameNob,
          nameNno: sp.nameNno,
          speciesGroupId: '8',
        },
        count: sp.count,
        estimated: false,
        countUnknown: false,
        unit: '',
        age: '',
        gender: '',
        activity: sp.activity,
        discoveryMethod: '',
        comment: '',
        privateComment: '',
        hideUntil: '',
        uncertain: false,
        notSpontaneous: false,
        interesting: false,
        notRefound: false,
        notFound: false,
        secondhand: false,
        coObservers: [],
      }));
      appState.observations.splice(0, appState.observations.length, ...demoList);
      doRenderObservations();
      this.refreshListTitle();
      feltApi?.syncAll();
    },
    getObservationCount() {
      return (appState.observations || []).length;
    },
    refreshListTitle() {
      const titleEl = document.getElementById('felt-sheet-title');
      const sheetEl = document.getElementById('felt-sheet') || document.querySelector('.felt-sheet');
      if (titleEl && sheetEl?.classList.contains('is-list')) {
        if (sheetEl.dataset.activeListTab === 'fellestur') {
          titleEl.textContent = t('felt.sheet.list_title_fellestur', { n: (appState.observations || []).length });
        } else {
          titleEl.textContent = t('felt.sheet.list_title', { n: (appState.observations || []).length });
        }
      }
    },
    openListSheet() {
      feltApi?.openListSheet?.({ forceOpen: true });
    },
    openMenuSheet() {
      feltApi?.openMenuSheet?.({ forceOpen: true });
    },
    closeSheet() {
      feltApi?.closeSheet?.();
    },
    closeKeyboard() {
      feltApi?.closeKeyboard?.();
    },
    syncAll() {
      feltApi?.syncAll?.();
    },
  };

  initOnboardingTour({ autoStart: true, adapter: tourAdapter });

  // /?lokasjon=naermeste vel næraste lokalitet med ein gong (t.d. frå snarveg)
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.get('lokasjon') === 'naermeste') {
      url.searchParams.delete('lokasjon');
      history.replaceState(history.state, '', url.pathname + url.search + url.hash);
      velgNaermesteLokalitet({
        appState,
        settLokalitet: makeSetCurrentPlaceAndUpdate(),
        onlyPrivate: skalKunVisaPrivateLokalitetar(),
      });
    }
  } catch { /* Ignorer ugyldig URL */ }

  // Hvis appen starter i Offline- eller Hybrid-modus, forhåndslast lagrede lokaliteter fra IndexedDB
  if (isOfflineMode() || isHybridMode()) {
    getAllOfflineLocations()
      .then((offlineSites) => {
        if (offlineSites && offlineSites.length > 0 && (!appState.currentAoSites || appState.currentAoSites.length === 0)) {
          appState.unfilteredAoSites = offlineSites;
          appState.currentAoSites = offlineSites;
          document.dispatchEvent(new CustomEvent('lokalitet:posisjon-oppdatert'));
        }
      })
      .catch(() => {});
  }
  };
  if (appState._venterPaInnhentetListe) {
    initKlar.then(() => {
      delete appState._venterPaInnhentetListe;
      ferdigMedOppstart();
    });
  } else {
    ferdigMedOppstart();
  }
});
