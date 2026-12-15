/**
 * Haptisk tilbakemelding (vibrasjon) ved aktivering av dra-og-slepp på mobil.
 *
 * - Android / Chrome / Samsung Internet: brukar `navigator.vibrate(ms)`.
 *   På Android Chrome gir ikkje `pointerdown`/`touchstart` åleine «sticky user
 *   activation» før første fullførte trykk (`touchend`/`pointerup`/`click`).
 *   Dersom nettlesaren avviser kallet (`false`) inne i `setTimeout`, held me
 *   prøv-igjen-lyttaren aktiv over både peikarrørsle og fullført trykk heilt
 *   til `navigator.vibrate` faktisk returnerer `true` (eller tidsvindauget går ut).
 * - iOS Safari (der `navigator.vibrate` ikkje finst): prøver diskret native
 *   `<input type="checkbox" switch>`-klikk som reserve for iOS 17.4–18.
 */

export const FLYTT_VIBRASJON_MS = 65;
const RETRY_VINDUGE_MS = 4000;

let pendingRetryCleanup = null;
let iosSwitchLabel = null;

function avbrytVentandeRetry() {
  if (typeof pendingRetryCleanup === 'function') {
    pendingRetryCleanup();
    pendingRetryCleanup = null;
  }
}

function erIosEnhet() {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod/i.test(ua)) return true;
  return navigator.platform === 'MacIntel' && Number(navigator.maxTouchPoints || 0) > 1;
}

function provIosSwitchHaptikk() {
  if (typeof document === 'undefined' || !document.body || !erIosEnhet()) return false;
  try {
    if (!iosSwitchLabel || !document.body.contains(iosSwitchLabel)) {
      const id = 'kryss-haptic-switch';
      let input = document.getElementById(id);
      if (!input) {
        input = document.createElement('input');
        input.type = 'checkbox';
        input.id = id;
        input.setAttribute('switch', '');
        input.setAttribute('aria-hidden', 'true');
        input.tabIndex = -1;
        input.style.cssText =
          'position:fixed;left:-9999px;top:-9999px;width:1px;height:1px;opacity:0;pointer-events:none;';
        const label = document.createElement('label');
        label.setAttribute('for', id);
        label.setAttribute('aria-hidden', 'true');
        label.style.cssText =
          'position:fixed;left:-9999px;top:-9999px;width:1px;height:1px;opacity:0;pointer-events:none;';
        document.body.appendChild(input);
        document.body.appendChild(label);
        iosSwitchLabel = label;
      } else {
        iosSwitchLabel = document.querySelector(`label[for="${id}"]`);
      }
    }
    if (iosSwitchLabel) {
      iosSwitchLabel.click();
      return true;
    }
  } catch {
    // Ignorer dersom nettlesaren ikkje støttar switch-reserve
  }
  return false;
}

function armerGestRetry(fn) {
  avbrytVentandeRetry();
  if (typeof document === 'undefined') return;

  const events = ['pointerup', 'touchend', 'click', 'pointerdown', 'touchstart', 'pointermove', 'touchmove'];
  let ferdig = false;
  const cleanup = () => {
    if (ferdig) return;
    ferdig = true;
    clearTimeout(utlopsTimer);
    events.forEach((ev) => document.removeEventListener(ev, onGest, true));
    if (pendingRetryCleanup === cleanup) pendingRetryCleanup = null;
  };

  const onGest = () => {
    const ok = fn();
    // Ikkje avslutt på t.d. pointermove dersom nettlesaren framleis blokkerer
    // før første fullførte trykk (touchend/pointerup/click).
    if (ok !== false) {
      cleanup();
    }
  };

  const utlopsTimer = setTimeout(cleanup, RETRY_VINDUGE_MS);
  events.forEach((ev) => document.addEventListener(ev, onGest, { capture: true, passive: true }));
  pendingRetryCleanup = cleanup;
}

/**
 * Utløys kort vibrasjon idet dra-og-slepp / flyttemodus blir aktivert.
 *
 * @param {number} [durationMs=FLYTT_VIBRASJON_MS]
 * @returns {boolean}
 */
export function utlosFlytteVibrasjon(durationMs = FLYTT_VIBRASJON_MS) {
  avbrytVentandeRetry();
  const ms = Number.isFinite(durationMs) && durationMs > 0 ? durationMs : FLYTT_VIBRASJON_MS;

  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      const ok = navigator.vibrate(ms);
      // I nettlesarar som returnerer false når vibrasjon er blokkert i setTimeout
      // (t.d. før første fullførte trykk), held me prøv-igjen aktiv til eit kall lukkast.
      if (ok === false) {
        armerGestRetry(() => {
          try {
            return navigator.vibrate(ms) !== false;
          } catch {
            return false;
          }
        });
        return false;
      }
      return true;
    } catch {
      // Ignorer nettlesarar som kastar feil ved vibrasjon
      return false;
    }
  }

  // Reserve for iOS Safari der navigator.vibrate ikkje er implementert
  if (erIosEnhet()) {
    provIosSwitchHaptikk();
    armerGestRetry(() => {
      provIosSwitchHaptikk();
      return true;
    });
    return true;
  }

  return false;
}
