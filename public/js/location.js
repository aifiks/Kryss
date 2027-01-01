/**
 * Location-modul for geolokasjon og AO-sites
 */


import { fetchAoSites, createAoSite, getCachedPrivateSites, ensureAoTokens, ensureAoPrivateSites, hasActiveAoLogin } from './api.js';
import { setLocationStatus, haversine, showToast } from './ui.js';
import { isOfflineMode, getAllOfflineLocations, fetchLocationsWithNetworkMode } from './offline-db.js';
import { saveLastKnownPosition, loadLastKnownPosition, clearLastKnownPosition } from './storage.js';
import { t } from './i18n.js';
import { initStedsnavnForslag } from './stedsnavn.js';
import { shouldShowOnlyPrivateSites } from './species-group-prefs.js';

/**
 * Standard kartsenter (Svortland, Bømlo) som brukes når brukerens GPS-posisjon
 * ikke er tilgjengelig, er ukjent eller tillatelse er avslått.
 */
export const DEFAULT_MAP_CENTER = {
  lat: 59.7928,
  lon: 5.1723,
  isFallback: true,
};


/**
 * Sjekk om et site er privat
 * @param {Object} site - Site-objekt
 * @returns {boolean} - true hvis privat
 */
export function isPrivateSite(site) {
  if (!site || typeof site !== 'object') return false;
  
  const raw = site.raw && typeof site.raw === 'object' ? site.raw : site;
  if (!raw || typeof raw !== 'object') return false;

  // Bruk isPrivate-flagget fra AO. Kun eksplisitt true / "true" er privat.
  if (Object.prototype.hasOwnProperty.call(raw, 'isPrivate')) {
    const v = raw.isPrivate;
    if (v === true || v === 'true') return true;
    if (v === false || v === 'false') return false;
  }
  
  if (Object.prototype.hasOwnProperty.call(raw, 'IsPrivate')) {
    const v = raw.IsPrivate;
    if (v === true || v === 'true') return true;
    if (v === false || v === 'false') return false;
  }

  return false;
}

/**
 * Hent navn på site
 * @param {Object} site - Site-objekt
 * @returns {string} - Site-navn
 */
export function getSiteLabel(site) {
  if (!site || typeof site !== 'object') return '';
  
  // Bruk konsekvent "name" fra AO som lokalitetsnavn
  if (typeof site.name === 'string' && site.name.trim()) {
    return site.name.trim();
  }
  
  const raw = site.raw && typeof site.raw === 'object' ? site.raw : site;
  if (raw && typeof raw.name === 'string' && raw.name.trim()) {
    return raw.name.trim();
  }
  
  return '';
}

/**
 * Hent kommune (evt. fylke) for et site
 * @param {Object} site - Site-objekt
 * @returns {string} - Kommunenavn, eller tom streng
 */
export function getSiteMunicipality(site) {
  if (!site || typeof site !== 'object') return '';

  const raw = site.raw && typeof site.raw === 'object' ? site.raw : {};
  const value = site.municipality || raw.municipalityName
    || site.county || raw.countyName;

  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Sjekk om brukeren vil se andres private lokasjoner (i kart og lokasjonsforslag)
 * @returns {boolean}
 */
export function shouldShowOthersPrivateSites() {
  return localStorage.getItem('showPrivateSitesOnMap') === '1'; // av som standard
}

/**
 * Slå sammen bbox-sites (fra /api/ao-sites) med cachet liste over brukerens
 * egne private lokasjoner, og filtrer bort andres private hvis innstillingen
 * for det er av. Delt av dropdown-forslaget (setAoSiteSuggestions) og
 * kartets panorer-oppdatering (map.js) — begge skal vise samme isMine-/
 * privat-logikk, ikke to divergerende kopier av den.
 * @param {Array} sites - Sites fra bbox-kallet
 * @param {Object} referencePosition - Posisjon å regne avstand fra {lat, lon}
 *   (brukerens GPS-posisjon ved første last, kartets senter ved panorering)
 * @param {number} searchRadiusMeters - Søkeradius i meter
 * @returns {Array} - Sammenslått og filtrert liste
 */
export function mergeAoSitesWithPrivateCache(sites, referencePosition, searchRadiusMeters, options = {}) {
  // Slå sammen bbox-sites med cachet liste over mine private lokasjoner
  const cachedPrivate = getCachedPrivateSites();
  const cachedIds = new Set(cachedPrivate.map(s => String(s.id)));
  let harFerskPrivatCache = false;
  try {
    const rawPrivat = typeof localStorage !== 'undefined' && localStorage.getItem('ao_private_sites');
    if (rawPrivat) {
      const parsed = JSON.parse(rawPrivat);
      if (parsed && !parsed.ufullstendig && Array.isArray(parsed.sites)) {
        const ttl = parsed.sites.length === 0 ? 10 * 60 * 1000 : 24 * 60 * 60 * 1000;
        harFerskPrivatCache = Date.now() - Number(parsed.ts || 0) <= ttl;
      }
    }
  } catch {
    harFerskPrivatCache = false;
  }
  const bboxSites = Array.isArray(sites)
    ? sites.filter((site) => {
        if (!site) return false;
        if (site.fraAo3 && !cachedIds.has(String(site.id))) return false;
        if (harFerskPrivatCache && site.isMine && isPrivateSite(site) && !cachedIds.has(String(site.id))) return false;
        return true;
      })
    : [];

  // Marker bbox-sites som isMine hvis de finnes i cachen
  const markedBbox = bboxSites.map(s => {
    if (!s.isMine && s.id != null && cachedIds.has(String(s.id))) {
      return { ...s, isMine: true };
    }
    return s;
  });

  // Legg til cachet private lokasjoner som ikke er innenfor bbox, men kun de nærmeste
  const bboxIds = new Set(bboxSites.map(s => s.id).filter(id => id != null).map(id => String(id)));
  const refLat = referencePosition && typeof referencePosition.lat === 'number' ? referencePosition.lat : null;
  const refLon = referencePosition && typeof referencePosition.lon === 'number' ? referencePosition.lon : null;
  const extraPrivate = cachedPrivate
    .filter(s => !bboxIds.has(String(s.id)))
    .map(s => {
      let dist = null;
      if (refLat != null && refLon != null && s.lat != null && s.lon != null) {
        dist = haversine(refLat, refLon, parseFloat(s.lat), parseFloat(s.lon));
      }
      return { ...s, isMine: true, isPrivate: true, _distance: dist };
    })
    .filter(s => s._distance != null && s._distance <= (searchRadiusMeters || 5000))
    .sort((a, b) => (a._distance ?? Infinity) - (b._distance ?? Infinity))
    .slice(0, 5);

  // Andres private lokasjoner vises kun hvis brukeren har skrudd det på — samme
  // valg som styrer kartet (settings.html). Egne private (isMine) vises alltid.
  // Kan overstyres med options.includeOthersPrivate = false (f.eks. ved redigering).
  const showOthersPrivate = options.includeOthersPrivate !== undefined
    ? Boolean(options.includeOthersPrivate)
    : shouldShowOthersPrivateSites();
  return [...markedBbox, ...extraPrivate]
    .filter(s => s.isMine || !isPrivateSite(s) || showOthersPrivate);
}

/**
 * Sett AO-site forslag i dropdown
 * @param {Array} sites - Liste med sites
 * @param {Object} currentPosition - Nåværende posisjon {lat, lon}
 * @param {HTMLElement} dropdown - Dropdown-element
 * @param {HTMLElement} aoSitesEl - AO-sites info-element
 * @param {HTMLInputElement} placeInput - Stedsnavn input-felt
 * @param {Function} setCurrentPlace - Callback for å sette nåværende sted
 * @param {number} searchRadiusMeters - Søkeradius i meter
 * @param {string} sortMode - 'standard' (mine → super → offentlig → andres private, så avstand)
 *   eller 'avstand' (kun avstand, uavhengig av type)
 * @returns {Array} - Oppdatert liste med sites
 */
export function setAoSiteSuggestions(sites, currentPosition, dropdown, aoSitesEl, placeInput, setCurrentPlace, searchRadiusMeters, sortMode = 'standard', onlyMine = false, options = {}) {
  if (onlyMine && typeof onlyMine === 'object') {
    options = onlyMine;
    onlyMine = Boolean(options.onlyMine);
  }
  console.log('currentPosition:', currentPosition);

  const mergedSites = mergeAoSitesWithPrivateCache(sites, currentPosition, searchRadiusMeters, options);
  const currentAoSites = onlyMine ? mergedSites.filter(s => s && s.isMine) : mergedSites;

  if (!dropdown) return currentAoSites;
  
  dropdown.innerHTML = '';
  dropdown.style.display = 'block';
  aoSitesEl.style.display = 'none';

  if (!currentAoSites.length) {
    dropdown.style.display = 'none';
    aoSitesEl.innerHTML = onlyMine
      ? t('location.no_private_sites_nearby')
      : t('location.no_sites_nearby');
    aoSitesEl.style.display = 'block';
    return currentAoSites;
  }

  // Sorter: mine private > superlokasjon > offentlig > privat, deretter på avstand
  const userLat = currentPosition && typeof currentPosition.lat === 'number' ? currentPosition.lat : null;
  const userLon = currentPosition && typeof currentPosition.lon === 'number' ? currentPosition.lon : null;
  
  if (userLat == null || userLon == null) {
    aoSitesEl.innerHTML = t('location.no_distance_available');
    aoSitesEl.style.display = 'block';
  }
  
  const withDist = currentAoSites.map(site => {
    let dist = null;
    const lat = parseFloat(site.lat);
    const lon = parseFloat(site.lon);
    if (userLat != null && userLon != null && !isNaN(lat) && !isNaN(lon)) {
      dist = haversine(userLat, userLon, lat, lon);
    }
    return { ...site, _distance: dist };
  });
  
  withDist.sort((a, b) => {
    if (sortMode === 'avstand') {
      // Kun avstand, uavhengig av type — filteret over har allerede tatt
      // stilling til om andres private skal være med i det hele tatt
      return (a._distance ?? Infinity) - (b._distance ?? Infinity);
    }
    // 1. Mine egne private først
    if ((a.isMine ? 1 : 0) !== (b.isMine ? 1 : 0)) return (b.isMine ? 1 : 0) - (a.isMine ? 1 : 0);
    // 2. Superlokasjon først
    if ((a.isSuper ? 1 : 0) !== (b.isSuper ? 1 : 0)) return (b.isSuper ? 1 : 0) - (a.isSuper ? 1 : 0);
    // 3. Offentlig før privat
    if (isPrivateSite(a) !== isPrivateSite(b)) return isPrivateSite(a) - isPrivateSite(b);
    // 4. Nærmest først
    if (a._distance != null && b._distance != null) return a._distance - b._distance;
    return 0;
  });

  // Maks 40 elementer — dropdownen scroller (max-height i CSS), så en høyere
  // grense her koster kun mer scrolling, ikke layout-brudd
  const visibleSites = withDist.filter(s => s && typeof s.name === 'string' && s.name.trim()).slice(0, 40);

  
  if (!visibleSites.length) {
    dropdown.style.display = 'none';
    aoSitesEl.innerHTML = t('location.no_sites_nearby');
    aoSitesEl.style.display = 'block';
    return currentAoSites;
  }

  // Legg til en tom "Velg lokasjon"-rad
  const emptyDiv = document.createElement('div');
  emptyDiv.className = 'ao-site-suggestion ao-site-empty';
  emptyDiv.textContent = t('location.select_placeholder');
  emptyDiv.style.color = 'var(--muted)';
  emptyDiv.style.cursor = 'default';
  dropdown.appendChild(emptyDiv);

  visibleSites.forEach((site) => {
    const item = document.createElement('div');
    item.className = 'ao-site-suggestion';
    item.style.display = 'flex';
    item.style.justifyContent = 'space-between';
    item.style.alignItems = 'center';
    item.style.gap = '8px';

    // Tekstdel
    const textSpan = document.createElement('div');
    textSpan.className = 'ao-site-text';
    textSpan.style.flex = '1';

    let label = getSiteLabel(site) || site.name;
    if (site.isMine) label = '⭐ ' + label;
    if (isPrivateSite(site)) label = '👤 ' + label;

    let distStr = '';
    if (site._distance != null) {
      distStr = site._distance < 1000
        ? ` (${Math.round(site._distance)} m)`
        : ` (${(site._distance / 1000).toFixed(1)} km)`;
    }

    label = label + distStr;
    textSpan.textContent = label;
    if (site.isSuper) textSpan.style.fontWeight = '700';
    textSpan.tabIndex = 0;

    // Kommune som undertekst — skiller lokaliteter med samme navn
    const municipality = getSiteMunicipality(site);
    if (municipality) {
      const subText = document.createElement('div');
      subText.textContent = municipality;
      subText.style.cssText = 'font-size: 0.75em; font-weight: 400; color: var(--muted);';
      textSpan.appendChild(subText);
    }

    const selectSite = () => {
      const name = getSiteLabel(site) || site.name;
      const siteId = site.id || null;
      setCurrentPlace(name, siteId, Boolean(site.isMine));
      if (placeInput) {
        placeInput.value = name;
        placeInput.dataset.autofilled = 'true';
      }
      dropdown.style.display = 'none';
    };

    textSpan.addEventListener('click', selectSite);
    textSpan.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        selectSite();
      }
    });

    // Hover-effekt på rad
    item.addEventListener('mouseenter', () => {
      item.style.background = 'rgba(59, 130, 246, 0.1)';
      item.style.borderColor = 'rgba(59, 130, 246, 0.3)';
    });
    item.addEventListener('mouseleave', () => {
      item.style.background = 'transparent';
      item.style.borderColor = 'transparent';
    });

    // Kartknapp
    const mapBtn = document.createElement('button');
    mapBtn.textContent = '🗺️';
    mapBtn.title = t('location.view_in_map');
    mapBtn.style.cssText = `
      background: transparent;
      border: 1px solid rgba(148, 163, 184, 0.3);
      border-radius: 6px;
      padding: 4px 8px;
      cursor: pointer;
      font-size: 1rem;
      opacity: 0.7;
      transition: all 0.2s;
      flex-shrink: 0;
    `;

    mapBtn.addEventListener('mouseenter', () => {
      mapBtn.style.opacity = '1';
      mapBtn.style.background = 'rgba(59, 130, 246, 0.15)';
      mapBtn.style.borderColor = 'rgba(59, 130, 246, 0.6)';
    });

    mapBtn.addEventListener('mouseleave', () => {
      mapBtn.style.opacity = '0.7';
      mapBtn.style.background = 'transparent';
      mapBtn.style.borderColor = 'rgba(148, 163, 184, 0.3)';
    });

    mapBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openMapWithTwoPoints(currentPosition, { lat: site.lat, lon: site.lon }, getSiteLabel(site) || site.name);
    });

    item.appendChild(textSpan);
    item.appendChild(mapBtn);
    dropdown.appendChild(item);
  });
  
  return currentAoSites;
}

/**
 * Initialiser geolokasjon
 * @param {Object} elements - Objekt med DOM-elementer
 * @param {Function} onPositionUpdate - Callback(position, sites, radiusUsed) når posisjon er
 *   oppdatert. radiusUsed er radiusen som FAKTISK ble sendt til fetchAoSites for dette
 *   forsøket — ikke nødvendigvis lik en senere lest live-verdi av radius-innstillingen,
 *   viktig for kallere som cacher resultatet sammen med hvilken radius det gjelder for.
 * @param {number} aoSizeMeters - Radius for AO-sites søk
 */
export function initLocation(elements, onPositionUpdate, aoSizeMeters = 1000) {
  const { locBtn, locMapBtn, locDot, locText } = elements;
  
  console.log('[initLocation] Kalles');
  
  if (!locBtn) {
    console.warn('[initLocation] Fant ikke #loc-btn');
    return;
  }
  
  console.log('[initLocation] Fant #loc-btn, setter event-listener');
  
  if (!navigator.geolocation) {
    setLocationStatus(locDot, locText, 'error', t('location.geolocation_unsupported'));
    return;
  }

  // Gjenopprett lagret status fra localStorage hvis tilgjengelig
  try {
    const savedStatus = localStorage.getItem('locationStatus');
    if (savedStatus) {
      const { mode, text } = JSON.parse(savedStatus);
      // Gjenopprett status uten å oppdatere klokkeslett. Teksten ble lagret
      // ferdig oversatt på forrige besøk - byttes språk mellom besøk, vises
      // den gamle teksten til neste ekte posisjonsoppdatering overskriver
      // den. Bevisst ikke løst med en tekst-gjetting her: en stabil nøkkel
      // ville kreve at locationStatus lagret nøkkel+variabler i stedet for
      // ferdig tekst, et større oppsett enn dette sjeldne hjørnetilfellet er
      // verdt (se docs/i18n-arkitektur-analyse.md).
      if (locText) locText.textContent = text;
      if (locDot) {
        if (mode === 'ok') {
          locDot.style.background = '#22c55e';
        } else if (mode === 'error') {
          locDot.style.background = '#ef4444';
        } else {
          locDot.style.background = '#6b7280';
        }
      }
    } else {
      setLocationStatus(locDot, locText, 'idle', t('location.idle_hint'));
    }
  } catch (e) {
    // Hvis localStorage feiler, bruk default
    setLocationStatus(locDot, locText, 'idle', t('location.idle_hint'));
  }

  const TARGET_GPS_ACCURACY_M = 15;
  let activeWatchId = null;
  let activeRefineTimeoutId = null;

  function stopActiveWatch() {
    if (activeWatchId !== null && navigator.geolocation && typeof navigator.geolocation.clearWatch === 'function') {
      navigator.geolocation.clearWatch(activeWatchId);
      activeWatchId = null;
    }
    if (activeRefineTimeoutId !== null) {
      clearTimeout(activeRefineTimeoutId);
      activeRefineTimeoutId = null;
    }
  }

  locBtn.addEventListener('click', () => {
    console.log('[loc-btn] Klikk registrert, starter geolokasjon');
    if (!navigator.geolocation) {
      setLocationStatus(locDot, locText, 'error', t('location.geolocation_unsupported'));
      return;
    }

    stopActiveWatch();

    setLocationStatus(locDot, locText, 'pending', t('location.fetching'));
    locBtn.disabled = true;

    // Les radius direkte fra inputfeltet hvis det finnes
    let effectiveAoSize = aoSizeMeters;
    const aoSizeInput = document.getElementById('ao-size');
    if (aoSizeInput) {
      const v = parseFloat(aoSizeInput.value);
      if (!isNaN(v) && v > 0) {
        effectiveAoSize = v;
      }
    }

    let bestPosition = null;
    let finished = false;
    let lastFetchedPosition = null;

    async function fetchAndApplySites(posToUse) {
      const { lat, lon, accuracy } = posToUse;
      const latStr = lat.toFixed(5);
      const lonStr = lon.toFixed(5);
      const accStr = Math.round(accuracy);

      if (locText) {
        locText.title = `${latStr}, ${lonStr} (±${accStr} m)`;
      }

      try {
        const { sites } = await fetchLocationsWithNetworkMode(lat, lon, effectiveAoSize, {
          ensureTokens: ensureAoPrivateSites,
          fetchOnline: fetchAoSites,
          persistOpportunistic: true,
        });
        lastFetchedPosition = posToUse;
        onPositionUpdate(posToUse, sites, effectiveAoSize);
      } catch (err) {
        console.warn('Feil ved henting av AO-lokaliteter', err);
        onPositionUpdate(posToUse, [], effectiveAoSize);
      } finally {
        const currentAccStr = Math.round((bestPosition || posToUse).accuracy);
        setLocationStatus(locDot, locText, 'ok', `${t('location.fetched_prefix')} (±${currentAccStr} m)`);
      }
    }

    async function finish() {
      if (finished) return;
      finished = true;
      clearTimeout(timeoutId);

      // Stopp GPS-watch kun hvis vi allerede har nådd høy presisjon (<= 15m) eller ikke fikk noen posisjon.
      // Hvis vi kun har grov nettverksposisjon (f.eks. ±100m), lar vi watchPosition fortsette i bakgrunnen
      // i opptil 25 sekunder til slik at fysisk GPS-chip rekker å låse satellitter (±5m).
      if (!bestPosition || bestPosition.accuracy <= TARGET_GPS_ACCURACY_M) {
        stopActiveWatch();
      } else {
        activeRefineTimeoutId = setTimeout(() => {
          stopActiveWatch();
        }, 25000);
      }

      if (!bestPosition) {
        console.warn('Ingen GPS-fix mottatt innen tidsfrist');
        setLocationStatus(locDot, locText, 'error', t('location.fetch_failed'));
        const fallbackSites = isOfflineMode() ? await getAllOfflineLocations().catch(() => []) : [];
        onPositionUpdate(null, fallbackSites, effectiveAoSize);
        if (typeof updateMapBtnVisibility === 'function') updateMapBtnVisibility();
        locBtn.disabled = false;
        return;
      }

      const accStr = Math.round(bestPosition.accuracy);
      setLocationStatus(locDot, locText, 'pending', `${t('location.fetched_prefix')} (±${accStr} m), ${t('location.fetching_sites_suffix')}`);

      await fetchAndApplySites(bestPosition);

      if (locMapBtn) {
        locMapBtn.style.display = 'block';
      }
      if (typeof updateMapBtnVisibility === 'function') updateMapBtnVisibility();
      locBtn.disabled = false;
    }

    function handleIncomingFix(pos) {
      const accuracy = pos.coords.accuracy;
      const candidate = {
        lat: pos.coords.latitude,
        lon: pos.coords.longitude,
        accuracy: accuracy,
      };

      const isBetter = !bestPosition || accuracy < bestPosition.accuracy;
      if (isBetter) {
        bestPosition = candidate;
        saveLastKnownPosition(candidate);
        console.log(`[loc] GPS-fix: ±${Math.round(accuracy)}m`);
      }

      if (!finished) {
        setLocationStatus(locDot, locText, 'pending', `${t('location.fetching')} ±${Math.round(accuracy)}m`);
        if (accuracy <= TARGET_GPS_ACCURACY_M) {
          finish();
        }
      } else if (isBetter) {
        // Bakgrunnsraffinering etter at grov posisjon (f.eks. ±100m) allerede er vist:
        // oppdater statustekst umiddelbart og hent lokaliteter på nytt ved bedre GPS-fix
        const accStr = Math.round(accuracy);
        const latStr = candidate.lat.toFixed(5);
        const lonStr = candidate.lon.toFixed(5);
        if (locText) {
          locText.title = `${latStr}, ${lonStr} (±${accStr} m)`;
        }
        setLocationStatus(locDot, locText, 'ok', `${t('location.fetched_prefix')} (±${accStr} m)`);

        const movedMeters = lastFetchedPosition
          ? haversine(lastFetchedPosition.lat, lastFetchedPosition.lon, candidate.lat, candidate.lon)
          : Infinity;
        if (movedMeters > 20 || accuracy <= TARGET_GPS_ACCURACY_M) {
          fetchAndApplySites(candidate);
        }
        if (accuracy <= TARGET_GPS_ACCURACY_M) {
          stopActiveWatch();
        }
      }
    }

    function startHighAccuracyWatch() {
      if (activeWatchId !== null) return;
      activeWatchId = navigator.geolocation.watchPosition(
        (pos) => {
          handleIncomingFix(pos);
        },
        async (err) => {
          console.warn('Feil ved geolokasjon (watchPosition)', err);
          if (err && err.code === 1) {
            clearLastKnownPosition();
          }
          if (!bestPosition && !finished) {
            stopActiveWatch();
            setLocationStatus(locDot, locText, 'error', t('location.fetch_failed'));
            const fallbackSites = isOfflineMode() ? await getAllOfflineLocations().catch(() => []) : [];
            onPositionUpdate(null, fallbackSites, effectiveAoSize);
            if (typeof updateMapBtnVisibility === 'function') updateMapBtnVisibility();
            locBtn.disabled = false;
            finished = true;
            clearTimeout(timeoutId);
          } else if (!finished) {
            finish();
          }
        },
        {
          enableHighAccuracy: true,
          maximumAge: 0,
          timeout: 30000,
        }
      );
    }

    // Start både getCurrentPosition og watchPosition med enableHighAccuracy: true og maximumAge: 0
    // slik at fysisk GPS-chip vekkes opp umiddelbart og fortsetter å strømme satellitt-fikser
    // helt til vi når <= 15m nøyaktighet (i stedet for å stoppe på et grovt ±100m nettverks-fix).
    startHighAccuracyWatch();

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        handleIncomingFix(pos);
      },
      (err) => {
        if (finished) return;
        console.warn('[loc] Initialt GPS-kall feilet, fortsetter GPS-watch', err);
        startHighAccuracyWatch();
      },
      {
        enableHighAccuracy: true,
        maximumAge: 0,
        timeout: 10000,
      }
    );

    const timeoutId = setTimeout(() => {
      console.log(`[loc] Primær tidsfrist etter 8s, bruker foreløpig beste posisjon (±${bestPosition ? Math.round(bestPosition.accuracy) + 'm' : 'ingen'})`);
      finish();
    }, 8000);
  });
}

/**
 * Åpne kart med nåværende posisjon
 * Bruker native kart-app på mobil (Apple Maps/Google Maps), Google Maps på desktop
 * @param {Object} position - Posisjon {lat, lon}
 */
export function openMap(position) {
  if (!position) return;

  const { lat, lon } = position;

  // Detekter plattform
  const ua = navigator.userAgent || '';
  const isIOS = /iPhone|iPad|iPod/.test(ua);
  const isAndroid = /Android/.test(ua);

  let url;

  if (isIOS) {
    // Apple Maps på iOS
    url = `https://maps.apple.com/?q=${encodeURIComponent(lat)},${encodeURIComponent(lon)}&ll=${encodeURIComponent(lat)},${encodeURIComponent(lon)}&z=16`;
  } else if (isAndroid) {
    // Google Maps på Android
    url = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(lat)},${encodeURIComponent(lon)}`;
  } else {
    // Desktop: Google Maps
    url = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(lat)},${encodeURIComponent(lon)}`;
  }

  window.open(url, '_blank', 'noopener');
}

/**
 * Åpne kartside med brukerposisjon og alle AO-lokaliteter
 * @param {Object} userPosition - Brukerens posisjon {lat, lon, accuracy}
 * @param {Array} sites - Liste med AO-lokaliteter
 * @param {number} sizeMeters - Valgt søkeradius i meter — kartet bruker denne
 *   uendret når det henter nye lokaliteter ved panorering
 */
export function openMapPage(userPosition, sites, sizeMeters, speciesGroup = '8', returnTo = '/', options = {}) {
  if (speciesGroup && typeof speciesGroup === 'object') {
    options = speciesGroup;
    speciesGroup = '8';
  }
  const hasValidCoords = userPosition
    && typeof userPosition.lat === 'number' && !isNaN(userPosition.lat)
    && typeof userPosition.lon === 'number' && !isNaN(userPosition.lon)
    && !userPosition.isFallback;

  if (hasValidCoords) {
    saveLastKnownPosition(userPosition);
  }

  let effectivePosition;
  if (hasValidCoords) {
    effectivePosition = {
      lat: userPosition.lat,
      lon: userPosition.lon,
      accuracy: userPosition.accuracy,
    };
  } else {
    // Dersom GPS-posisjon mangler: åpne der kartet sist ble lukket, ellers siste kjente
    // posisjon, og ved første åpning standard fallback-posisjon (Svortland, Bømlo).
    let lastMapCenter = null;
    try {
      const rawCenter = localStorage.getItem('lastMapCenter_v1');
      if (rawCenter) lastMapCenter = JSON.parse(rawCenter);
    } catch (_) {}
    const lastKnown = loadLastKnownPosition();
    if (lastMapCenter && typeof lastMapCenter.lat === 'number' && typeof lastMapCenter.lon === 'number') {
      effectivePosition = {
        lat: lastMapCenter.lat,
        lon: lastMapCenter.lon,
        isFallback: true,
      };
    } else if (lastKnown && typeof lastKnown.lat === 'number' && typeof lastKnown.lon === 'number') {
      effectivePosition = {
        lat: lastKnown.lat,
        lon: lastKnown.lon,
        accuracy: lastKnown.accuracy,
        isFallback: true,
        isLastKnown: true,
      };
    } else {
      effectivePosition = { ...DEFAULT_MAP_CENTER };
    }
  }

  const effectiveSizeMeters = (typeof sizeMeters === 'number' && sizeMeters > 0) ? sizeMeters : 1000;
  const rawGroup = String(speciesGroup || '8').trim();
  const effectiveSpeciesGroup = /^\d+$/.test(rawGroup) ? rawGroup : '8';
  const safeReturnTo = (typeof returnTo === 'string' && returnTo.startsWith('/') && !returnTo.startsWith('//'))
    ? returnTo
    : '/';
  const explicitOnlyPrivate = typeof options?.onlyPrivate === 'boolean' ? options.onlyPrivate : null;
  const onlyPrivate = explicitOnlyPrivate !== null
    ? explicitOnlyPrivate
    : shouldShowOnlyPrivateSites(effectiveSpeciesGroup);
  let sitesToStore = Array.isArray(sites) ? sites : [];
  if (onlyPrivate) {
    sitesToStore = sitesToStore.filter(s => s && s.isMine);
  }

  const rawInitialView = options && options.initialView;
  const initialView = (
    rawInitialView
    && typeof rawInitialView.lat === 'number' && !isNaN(rawInitialView.lat)
    && typeof rawInitialView.lon === 'number' && !isNaN(rawInitialView.lon)
  )
    ? {
        lat: rawInitialView.lat,
        lon: rawInitialView.lon,
        ...(typeof rawInitialView.zoom === 'number' && !isNaN(rawInitialView.zoom)
          ? { zoom: rawInitialView.zoom }
          : {}),
      }
    : null;

  // Vald lokalitet med kjend posisjon: kartet opnar seg der, ikkje på GPS.
  const rawFokus = options && options.fokus;
  const fokus = (
    rawFokus
    && Number.isFinite(Number(rawFokus.lat))
    && Number.isFinite(Number(rawFokus.lon))
  )
    ? { lat: Number(rawFokus.lat), lon: Number(rawFokus.lon) }
    : null;

  // Hvis sites er en hel offline-dump (tusenvis av lokaliteter med geometri),
  // filtrer til nærområdet rundt kartets startposisjon slik at localStorage (5 MB)
  // ikke kaster QuotaExceededError og blokkerer navigasjonen til /map.html.
  const filterCenter = initialView || fokus || effectivePosition;
  if (sitesToStore.length > 250 && filterCenter && typeof filterCenter.lat === 'number' && typeof filterCenter.lon === 'number') {
    const maxRadiusMeters = Math.max(effectiveSizeMeters * 3, 15000);
    sitesToStore = sitesToStore.filter((s) => {
      if (!s || typeof s.lat !== 'number' || typeof s.lon !== 'number') return false;
      return haversine(filterCenter.lat, filterCenter.lon, s.lat, s.lon) <= maxRadiusMeters;
    });
  }

  // Lagre data i localStorage (med fallback uten lokalitetsliste ved full kvote)
  const hideOthersPrivate = Boolean(options && options.hideOthersPrivate);
  const mapData = {
    userPosition: effectivePosition,
    sites: sitesToStore,
    sizeMeters: effectiveSizeMeters,
    speciesGroup: effectiveSpeciesGroup,
    returnTo: safeReturnTo,
    ...(initialView ? { initialView } : {}),
    ...(fokus ? { fokus } : {}),
    ...(hideOthersPrivate ? { hideOthersPrivate: true } : {}),
  };

  try {
    localStorage.setItem('mapData', JSON.stringify(mapData));
  } catch (e) {
    console.warn('Kunne ikke lagre full mapData i localStorage, lagrer kun posisjon:', e);
    try {
      localStorage.setItem('mapData', JSON.stringify({
        userPosition: effectivePosition,
        sites: [],
        sizeMeters: effectiveSizeMeters,
        speciesGroup: effectiveSpeciesGroup,
        returnTo: safeReturnTo,
        ...(initialView ? { initialView } : {}),
        ...(fokus ? { fokus } : {}),
        ...(hideOthersPrivate ? { hideOthersPrivate: true } : {}),
      }));
    } catch (_) {
      // Ignorer — map.html faller tilbake til siste kjente posisjon / standardposisjon
    }
  }

  // Naviger til kartsiden i samme fane — map.html har egen «← Tilbake»-lenke.
  // window.open('_blank') brøt ut av PWA-en på iOS (åpnet Safari i stedet for
  // å bli værende i den installerte app-konteksten).
  const params = new URLSearchParams();
  if (onlyPrivate) {
    params.set('mode', 'private');
    params.set('speciesGroup', effectiveSpeciesGroup);
  } else if (effectiveSpeciesGroup !== '8') {
    params.set('speciesGroup', effectiveSpeciesGroup);
  }
  if (safeReturnTo !== '/') {
    params.set('returnTo', safeReturnTo);
  }
  const qs = params.toString();
  window.location.href = qs ? `/map.html?${qs}` : '/map.html';
}

/**
 * Åpne kart med to punkter (egen posisjon og lokalitet)
 * Bruker native kart-app på mobil (Apple Maps/Google Maps), Google Maps på desktop
 * @param {Object} fromPos - Fra-posisjon {lat, lon}
 * @param {Object} toPos - Til-posisjon {lat, lon}
 * @param {string} locationName - Navn på destinasjonen
 */
/**
 * Sjekk om bruker er innlogget på AO
 * @returns {boolean}
 */
export function isAoLoggedIn() {
  try {
    const t = JSON.parse(localStorage.getItem('ao_tokens') || '{}');
    const harAo3 = Boolean(t && t.ao3Cookies && t.ao3UserId);
    const harAo2 = Boolean(t && t.loginToken && t.authCookie);
    return Boolean(localStorage.getItem('ao_username') && (harAo3 || harAo2));
  } catch {
    return false;
  }
}

/**
 * Oppdater synlighet av opprett-lokasjon-knappen
 * @param {Object} currentPosition - Nåværende posisjon {lat, lon}
 */
export function updateCreateSiteBtnVisibility(currentPosition) {
  const btn = document.getElementById('create-site-btn');
  if (!btn) return;

  const hasPosition = currentPosition && typeof currentPosition.lat === 'number';
  const loggedIn = isAoLoggedIn();

  btn.style.display = (hasPosition && loggedIn) ? '' : 'none';
}

/**
 * Initialiser opprett-lokasjon-funksjonalitet
 * @param {Function} getPosition - Funksjon som returnerer nåværende posisjon
 * @param {Function} getPlaceName - Funksjon som returnerer nåværende stedsnavn
 * @param {Function} onSiteCreated - Callback(name, siteId) etter vellykket opprettelse
 */
export function initCreateSite(getPosition, getPlaceName, onSiteCreated) {
  const btn = document.getElementById('create-site-btn');
  const modal = document.getElementById('create-site-modal');
  const nameInput = document.getElementById('create-site-name');
  const accuracySelect = document.getElementById('create-site-accuracy');
  const submitBtn = document.getElementById('create-site-submit');
  const cancelBtn = document.getElementById('create-site-cancel');
  const statusEl = document.getElementById('create-site-status');

  const mapImg = document.getElementById('create-site-map');

  if (!btn || !modal) return;

  // Navneforslag fra Kartverket for posisjonen. Fyller aldri feltet uten et trykk.
  const stedsnavnForslag = initStedsnavnForslag({
    container: document.getElementById('create-site-name-forslag'),
    input: nameInput,
    debounceMs: 0,
  });

  function openModal() {
    nameInput.value = getPlaceName() || '';
    statusEl.style.display = 'none';
    submitBtn.disabled = false;

    // Vis kartbilde fra OSM tile (kun når ikke i streng Offline-modus)
    const pos = getPosition();
    const mapAttrEl = document.getElementById('create-site-map-attr');
    if (pos && mapImg && !isOfflineMode()) {
      const z = 15;
      const latRad = pos.lat * Math.PI / 180;
      const tileX = Math.floor((pos.lon + 180) / 360 * Math.pow(2, z));
      const tileY = Math.floor((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2 * Math.pow(2, z));
      mapImg.src = `https://tile.openstreetmap.org/${z}/${tileX}/${tileY}.png`;
      if (mapAttrEl) mapAttrEl.style.display = '';
    } else if (mapAttrEl) {
      mapAttrEl.style.display = 'none';
    }

    if (pos) stedsnavnForslag.oppdater(pos.lat, pos.lon);
    else stedsnavnForslag.tom();
    modal.style.display = 'flex';
  }

  function closeModal() {
    modal.style.display = 'none';
    stedsnavnForslag.tom();
  }

  function showStatus(msg, isError) {
    statusEl.textContent = msg;
    statusEl.style.display = 'block';
    statusEl.style.background = isError ? 'rgba(239,68,68,0.15)' : 'rgba(34,197,94,0.15)';
    statusEl.style.color = isError ? '#ef4444' : '#22c55e';
  }

  btn.addEventListener('click', openModal);
  cancelBtn.addEventListener('click', closeModal);

  // Lukk ved klikk på bakgrunn
  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeModal();
  });

  submitBtn.addEventListener('click', async () => {
    const name = nameInput.value.trim();
    if (!name) {
      showStatus(t('location.create_enter_name'), true);
      return;
    }

    const pos = getPosition();
    if (!pos || !pos.lat || !pos.lon) {
      showStatus(t('location.create_no_gps'), true);
      return;
    }

    submitBtn.disabled = true;
    showStatus(t('location.create_logging_in'), false);

    try {
      const loggedIn = await ensureAoTokens();
      if (!loggedIn) {
        showStatus(t('location.create_login_failed'), true);
        submitBtn.disabled = false;
        return;
      }

      showStatus(t('location.create_creating'), false);
      const result = await createAoSite(name, pos.lat, pos.lon, parseInt(accuracySelect.value));

      if (result.success) {
        showStatus(result.message || t('location.create_created'), false);
        setTimeout(() => {
          closeModal();
          if (onSiteCreated) onSiteCreated(name, (result.siteId > 0 || result.pending) ? result.siteId : null);
        }, 1500);
      } else {
        showStatus(result.message || result.error || t('location.create_unknown_error'), true);
        submitBtn.disabled = false;
      }
    } catch (e) {
      showStatus(t('location.create_network_error', { msg: e.message }), true);
      submitBtn.disabled = false;
    }
  });
}

export function openMapWithTwoPoints(fromPos, toPos, locationName = 'Lokalitet') {
  if (!fromPos || !toPos) {
    console.warn('openMapWithTwoPoints: Mangler posisjon(er)');
    return;
  }

  const fromLat = fromPos.lat;
  const fromLon = fromPos.lon;
  const toLat = parseFloat(toPos.lat);
  const toLon = parseFloat(toPos.lon);

  if (isNaN(toLat) || isNaN(toLon)) {
    console.warn('openMapWithTwoPoints: Ugyldig til-posisjon', toPos);
    return;
  }

  // Detekter plattform
  const ua = navigator.userAgent || '';
  const isIOS = /iPhone|iPad|iPod/.test(ua);
  const isAndroid = /Android/.test(ua);

  let url;

  if (isIOS) {
    // Apple Maps på iOS - støtter directions med saddr og daddr
    url = `https://maps.apple.com/?saddr=${encodeURIComponent(fromLat)},${encodeURIComponent(fromLon)}&daddr=${encodeURIComponent(toLat)},${encodeURIComponent(toLon)}&dirflg=d`;
  } else if (isAndroid) {
    // Google Maps på Android - bruker saddr og daddr for directions
    url = `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(fromLat)},${encodeURIComponent(fromLon)}&destination=${encodeURIComponent(toLat)},${encodeURIComponent(toLon)}&travelmode=driving`;
  } else {
    // Desktop: Google Maps directions
    url = `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(fromLat)},${encodeURIComponent(fromLon)}&destination=${encodeURIComponent(toLat)},${encodeURIComponent(toLon)}&travelmode=driving`;
  }

  window.open(url, '_blank', 'noopener');
}

function hentGpsForNaermeste(fallback) {
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      return resolve(fallback || null);
    }
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy }),
      () => resolve(fallback || null),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 },
    );
  });
}

/** Rein funksjon: lokaliteten med kortast avstand til posisjonen. */
export function naermesteLokalitet(posisjon, sites) {
  if (!posisjon || !Number.isFinite(Number(posisjon.lat)) || !Number.isFinite(Number(posisjon.lon))) return null;
  let beste = null;
  for (const s of sites || []) {
    if (!s || !s.name) continue;
    const lat = parseFloat(s.lat ?? s.latitude);
    const lon = parseFloat(s.lon ?? s.longitude);
    if (Number.isNaN(lat) || Number.isNaN(lon)) continue;
    const d = haversine(posisjon.lat, posisjon.lon, lat, lon);
    if (d == null) continue;
    if (!beste || d < beste.avstand) beste = { site: s, avstand: d };
  }
  return beste;
}

async function egnePrivateMangler() {
  if (isOfflineMode() || !hasActiveAoLogin()) return false;
  try { return (await ensureAoPrivateSites()) !== true; } catch { return true; }
}

export const privatAdvarsel = () => t('tale.privat_advarsel');

/**
 * Finn lokaliteten nærast der brukaren står (støttar online, hybrid og offline).
 * For ikkje-fugl-artsgrupper (onlyPrivate=true) blir berre eigne private lokalitetar vurderte.
 */
export async function finnNaermeste(fallbackPosisjon, { onlyPrivate = false } = {}) {
  const [pos, privatMangler] = await Promise.all([
    hentGpsForNaermeste(fallbackPosisjon),
    egnePrivateMangler(),
  ]);
  if (!pos) return { feil: t('tale.ingen_gps') };

  if (onlyPrivate) {
    const privateSites = getCachedPrivateSites().map((s) => ({ ...s, isMine: true, isPrivate: true }));
    for (const radius of [1000, 3000]) {
      const innanRadius = privateSites.filter((s) => {
        const lat = parseFloat(s.lat ?? s.latitude);
        const lon = parseFloat(s.lon ?? s.longitude);
        if (Number.isNaN(lat) || Number.isNaN(lon)) return false;
        const d = haversine(pos.lat, pos.lon, lat, lon);
        return d != null && d <= radius;
      });
      const beste = naermesteLokalitet(pos, innanRadius);
      if (beste) return { ...beste, posisjon: pos, privatMangler };
    }
    return { feil: t('tale.ingen_naer') };
  }

  for (const radius of [1000, 3000]) {
    let rawSites = [];
    try {
      const res = await fetchLocationsWithNetworkMode(pos.lat, pos.lon, radius, {
        fetchOnline: (lat, lon, r) => fetchAoSites(lat, lon, r),
      });
      rawSites = Array.isArray(res?.sites) ? res.sites : [];
    } catch {
      rawSites = [];
    }
    const sites = mergeAoSitesWithPrivateCache(rawSites, pos, radius);
    const beste = naermesteLokalitet(pos, sites);
    if (beste && beste.avstand <= radius) {
      return { ...beste, posisjon: pos, privatMangler };
    }
  }
  return { feil: t('tale.ingen_naer') };
}

/**
 * Finn og vel næraste lokalitet med eitt trykk, og vis ei tydeleg stadfesting på skjermen.
 */
export async function velgNaermesteLokalitet({ appState, settLokalitet, onlyPrivate = false }) {
  showToast(t('main.naermeste.finner'), { raw: true, duration: 10000, stor: true });
  const fallbackPos = (appState?.currentPosition && !appState.currentPosition.isFallback)
    ? appState.currentPosition
    : null;
  const res = await finnNaermeste(fallbackPos, { onlyPrivate });
  if (res.feil) {
    showToast(`❌ ${res.feil}`, { raw: true, duration: 5000, stor: true });
    return null;
  }
  if (appState) {
    appState.currentPosition = { ...res.posisjon, isFallback: false };
    saveLastKnownPosition(appState.currentPosition);
  }
  settLokalitet(res.site.name, res.site.id ?? null, Boolean(res.site.isMine), res.site);
  const melding = document.createElement('div');
  const linje = (tekst, stil) => {
    const el = document.createElement('div');
    el.textContent = tekst;
    el.style.cssText = stil;
    melding.appendChild(el);
  };
  linje(`📍 ${res.site.name}`, 'font-weight:700;overflow-wrap:anywhere;');
  linje(t('tale.unna', { m: Math.round(res.avstand) }), 'font-size:0.75em;margin-top:4px;');
  if (res.privatMangler) linje(privatAdvarsel(), 'font-size:0.65em;margin-top:10px;');
  showToast(melding, { raw: true, duration: res.privatMangler ? 6000 : 3000, stor: true });
  return res;
}

