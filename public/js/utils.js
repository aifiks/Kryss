/**
 * Felles hjelpefunksjoner for frontend-moduler.
 */

/**
 * Formater Date til lokal ISO-lignende streng (YYYY-MM-DDTHH:MM:SS)
 * som bevarer lokal tid ved parsing.
 */
export function toLocalISOString(date) {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mi = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}T${hh}:${mi}:${ss}`;
}

/**
 * Beregn avstand mellom to punkter (haversine-formel).
 * @param {number} lat1 - Latitude punkt 1
 * @param {number} lon1 - Longitude punkt 1
 * @param {number} lat2 - Latitude punkt 2
 * @param {number} lon2 - Longitude punkt 2
 * @returns {number|null} - Avstand i meter, eller null hvis ugyldig
 */
export function haversine(lat1, lon1, lat2, lon2) {
  if (lat1 == null || lon1 == null || lat2 == null || lon2 == null) return null;
  const R = 6371e3;
  const φ1 = (lat1 * Math.PI) / 180;
  const φ2 = (lat2 * Math.PI) / 180;
  const Δφ = ((lat2 - lat1) * Math.PI) / 180;
  const Δλ = ((lon2 - lon1) * Math.PI) / 180;

  const a = Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
    Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return R * c;
}

export const GPS_SETTLE_MS = 1800;
const GPS_EARLY_CONFIRM_MIN_MS = 600;
const GPS_STALE_FIX_MAX_AGE_MS = 3000;

/**
 * Hent ein stabilisert GPS-posisjon før kartet panorerer/zoomar inn.
 *
 * Når ein har flytta seg til ein ny stad og trykkjer på posisjonssymbolet,
 * leverer mobil-nettlesaren ofte først eit gamalt eller grovt oppslag før
 * satellittane låser seg 0,5–2 sek seinare. Med eit kort roe-vindauge (~1,8 s)
 * via watchPosition slepp kartet å hoppa fleire gonger.
 *
 * Dersom miljøet berre har getCurrentPosition (utan watchPosition), fell me
 * tilbake til eit ferskt enkeltkall (maximumAge: 0).
 */
export function hentStabilGpsPosisjon({
  geolocation = (typeof navigator !== 'undefined' ? navigator.geolocation : null),
  settleMs = GPS_SETTLE_MS,
  timeoutMs = 12000,
  goodAccuracyM = 25,
  stableDistanceM = 20,
  onPosition,
  onError,
} = {}) {
  const hasWatch = Boolean(geolocation && typeof geolocation.watchPosition === 'function');
  const hasGet = Boolean(geolocation && typeof geolocation.getCurrentPosition === 'function');
  if (!hasWatch && !hasGet) {
    if (typeof onError === 'function') onError({ code: 2, message: 'Geolocation unavailable' });
    return () => {};
  }

  let done = false;
  let watchId = null;
  let settleTimer = null;
  let hardTimer = null;
  let settleWindowElapsed = false;
  let bestFix = null;
  let prevFreshFix = null;
  const startedAt = Date.now();

  const cleanup = () => {
    if (settleTimer !== null) {
      clearTimeout(settleTimer);
      settleTimer = null;
    }
    if (hardTimer !== null) {
      clearTimeout(hardTimer);
      hardTimer = null;
    }
    if (watchId !== null && typeof geolocation.clearWatch === 'function') {
      try {
        geolocation.clearWatch(watchId);
      } catch (_) {}
      watchId = null;
    }
  };

  const finishSuccess = (fix) => {
    if (done) return;
    done = true;
    cleanup();
    if (typeof onPosition === 'function') onPosition(fix);
  };

  const finishError = (err) => {
    if (done) return;
    done = true;
    cleanup();
    if (typeof onError === 'function') onError(err);
  };

  const cancel = () => {
    if (done) return;
    done = true;
    cleanup();
  };

  const parseFix = (pos) => {
    if (!pos || !pos.coords) return null;
    const lat = pos.coords.latitude;
    const lon = pos.coords.longitude;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    const accuracy = Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : null;
    const timestamp = Number.isFinite(pos.timestamp) ? pos.timestamp : Date.now();
    const isFresh = timestamp >= startedAt - GPS_STALE_FIX_MAX_AGE_MS;
    return { lat, lon, accuracy, timestamp, isFresh };
  };

  if (!hasWatch) {
    geolocation.getCurrentPosition(
      (pos) => {
        const fix = parseFix(pos);
        if (!fix) {
          finishError({ code: 2, message: 'Invalid GPS position' });
          return;
        }
        finishSuccess(fix);
      },
      (err) => finishError(err),
      { enableHighAccuracy: true, maximumAge: 0, timeout: timeoutMs },
    );
    return cancel;
  }

  const pickBetterFix = (current, incoming) => {
    if (!current) return incoming;
    // Ein fersk måling slår alltid ein gamal mellomlagra posisjon frå OS-et
    if (!current.isFresh && incoming.isFresh) return incoming;
    if (current.isFresh && !incoming.isFresh) return current;

    // Dersom posisjonen flyttar seg tydeleg, tek me den nyaste målinga (med
    // mindre ho er drastisk grovare) så eit gamalt presist fix ikkje låser oss
    const movedM = haversine(current.lat, current.lon, incoming.lat, incoming.lon);
    const curAcc = current.accuracy ?? Infinity;
    const incAcc = incoming.accuracy ?? Infinity;
    if (movedM != null && movedM > stableDistanceM) {
      if (incAcc <= Math.max(curAcc * 2.5, 100)) return incoming;
      return current;
    }

    return incAcc <= curAcc ? incoming : current;
  };

  if (settleMs > 0) {
    settleTimer = setTimeout(() => {
      settleTimer = null;
      settleWindowElapsed = true;
      if (bestFix) {
        finishSuccess(bestFix);
      }
    }, settleMs);
  } else {
    settleWindowElapsed = true;
  }

  if (timeoutMs > 0) {
    hardTimer = setTimeout(() => {
      hardTimer = null;
      if (bestFix) {
        finishSuccess(bestFix);
      } else {
        finishError({ code: 3, message: 'GPS timeout' });
      }
    }, timeoutMs);
  }

  watchId = geolocation.watchPosition(
    (pos) => {
      if (done) return;
      const fix = parseFix(pos);
      if (!fix) return;

      bestFix = pickBetterFix(bestFix, fix);

      if (settleWindowElapsed) {
        finishSuccess(bestFix);
        return;
      }

      // Tidleg stadfesting dersom to påfølgjande ferske og nøyaktige målingar
      // etter minst 600 ms ligg på same stad (då har GPS-en alt roa seg).
      const elapsed = Date.now() - startedAt;
      if (
        fix.isFresh &&
        prevFreshFix &&
        fix.accuracy != null &&
        fix.accuracy <= goodAccuracyM &&
        prevFreshFix.accuracy != null &&
        prevFreshFix.accuracy <= goodAccuracyM &&
        elapsed >= GPS_EARLY_CONFIRM_MIN_MS
      ) {
        const distM = haversine(prevFreshFix.lat, prevFreshFix.lon, fix.lat, fix.lon);
        if (distM != null && distM <= stableDistanceM) {
          finishSuccess(bestFix);
          return;
        }
      }

      if (fix.isFresh) {
        prevFreshFix = fix;
      }
    },
    (err) => {
      if (done) return;
      if (err && err.code === 1) {
        finishError(err);
        return;
      }
      if (bestFix) {
        finishSuccess(bestFix);
      } else {
        finishError(err);
      }
    },
    { enableHighAccuracy: true, maximumAge: 0, timeout: timeoutMs },
  );

  // Dersom watchPosition svarte synkront og alt avslutta før watchId vart sett
  if (done && watchId !== null && typeof geolocation.clearWatch === 'function') {
    try {
      geolocation.clearWatch(watchId);
    } catch (_) {}
    watchId = null;
  }

  return cancel;
}

