/**
 * Tidsstyring, tilstand og regionval for Nyttårskryss-modus (NX) i Kryss.
 *
 * Konkurransen går 31.12.2026 t.o.m. 02.01.2027 på nx.ifix.no.
 * Temaet og UI-elementa er synlege heile dagen før og heile dagen etter
 * konkurransen: 30.12.2026 t.o.m. 03.01.2027 (inklusiv, lokal dato).
 * Utanom dette tidsrommet vert alle spor etter konkurransen automatisk skjulte
 * frå brukargrensesnittet, og funksjonaliteten ligg i dvale inntil utviklaren
 * bestemmer noko anna.
 *
 * Utviklartesting utanfor tidsrommet:
 * - Set testdato i URL: `?nx_date=2026-12-31` (fjern med `?nx_date=clear`), eller
 * - Set i nettlesarkonsollen: `localStorage.setItem('nyttaar_test_date_v1', '2026-12-31')`
 */

export const NYTTAAR_COMPETITION_START = '2026-12-31';
export const NYTTAAR_COMPETITION_END = '2027-01-02';
export const NYTTAAR_WINDOW_START = '2026-12-30';
export const NYTTAAR_WINDOW_END = '2027-01-03';

export const NYTTAAR_MODE_KEY = 'nyttaar_mode_v1';
export const NYTTAAR_PROMPT_ANSWERED_KEY = 'nyttaar_prompt_answered_v1';
export const NYTTAAR_TEST_DATE_KEY = 'nyttaar_test_date_v1';
export const NYTTAAR_REGION_KEY = 'nyttaar_region_v1';
export const NYTTAAR_REGION_ONBOARDED_KEY = 'nyttaar_region_onboarded_v1';

export const VALID_REGIONS = [
  'Nordhordland',
  'Midthordland',
  'Indre Hordaland',
  'Sunnhordland',
];

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Formaterer ein lokal Date-instans som YYYY-MM-DD.
 * @param {Date} [date]
 * @returns {string}
 */
export function formatLocalIsoDate(date = new Date()) {
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Leser valfri testdato frå URL (`?nx_date=YYYY-MM-DD` / `?nx_date=clear`)
 * eller `localStorage.nyttaar_test_date_v1`.
 * @returns {string|null}
 */
export function syncAndReadTestDate() {
  try {
    if (typeof window !== 'undefined' && window.location && window.location.search) {
      const params = new URLSearchParams(window.location.search);
      const q = (params.get('nx_date') || '').trim();
      if (q === 'clear' || q === 'reset' || q === 'off') {
        localStorage.removeItem(NYTTAAR_TEST_DATE_KEY);
        return null;
      }
      if (ISO_DATE_RE.test(q)) {
        localStorage.setItem(NYTTAAR_TEST_DATE_KEY, q);
        return q;
      }
    }
  } catch {
    // Ignorer URL-/storage-feil
  }
  try {
    const saved = (localStorage.getItem(NYTTAAR_TEST_DATE_KEY) || '').trim();
    if (ISO_DATE_RE.test(saved)) return saved;
  } catch {
    // Ignorer
  }
  return null;
}

/**
 * Returnerer gjeldande kalenderdato (YYYY-MM-DD), med støtte for testdato.
 * @param {Date|string|null} [now]
 * @returns {string}
 */
export function getEffectiveIsoDate(now = null) {
  if (typeof now === 'string' && ISO_DATE_RE.test(now.trim())) {
    return now.trim();
  }
  if (now instanceof Date && !Number.isNaN(now.getTime())) {
    return formatLocalIsoDate(now);
  }
  const testDate = syncAndReadTestDate();
  if (testDate) return testDate;
  return formatLocalIsoDate(new Date());
}

/**
 * Er gjeldande dato innanfor visingsperioden 30.12.2026–03.01.2027
 * (dagen før konkurransen t.o.m. dagen etter)?
 * @param {Date|string|null} [now]
 * @returns {boolean}
 */
export function isWithinNyttaarWindow(now = null) {
  const iso = getEffectiveIsoDate(now);
  return iso >= NYTTAAR_WINDOW_START && iso <= NYTTAAR_WINDOW_END;
}

/**
 * Leser lagra modustilstand: 'manual_on' | 'season' | 'off' | null.
 * @returns {'manual_on'|'season'|'off'|null}
 */
export function getStoredNyttaarMode() {
  try {
    const raw = (localStorage.getItem(NYTTAAR_MODE_KEY) || '').trim();
    if (raw === 'manual_on' || raw === 'season' || raw === 'off') return raw;
    if (raw === 'on' || raw === '1' || raw === 'true') return 'manual_on';
  } catch {
    // Ignorer
  }
  return null;
}

/**
 * Er Nyttårskryss-modus aktiv no?
 * Utanom visingsperioden (30.12.2026–03.01.2027) ligg funksjonaliteten alltid
 * i dvale (returnerer false) så alle spor etter konkurransen vert skjulte frå UI.
 * Innanfor perioden er modusen aktiv dersom brukaren har skrudd han på.
 * @param {Date|string|null} [now]
 * @returns {boolean}
 */
export function isNyttaarModeActive(now = null) {
  if (!isWithinNyttaarWindow(now)) return false;
  const mode = getStoredNyttaarMode();
  return mode === 'season' || mode === 'manual_on';
}

/**
 * Skal fyrstegongs-popupen om å aktivera Nyttårskryss-modus visast?
 * Visast berre éin gong innanfor 30.12.2026–03.01.2027 dersom brukaren ikkje alt
 * har svart på popupen eller gjort eit val i innstillingane.
 * @param {Date|string|null} [now]
 * @returns {boolean}
 */
export function shouldShowNyttaarPrompt(now = null) {
  if (!isWithinNyttaarWindow(now)) return false;
  if (getStoredNyttaarMode() !== null) return false;
  try {
    if (localStorage.getItem(NYTTAAR_PROMPT_ANSWERED_KEY)) return false;
  } catch {
    return false;
  }
  return true;
}

/**
 * Set mørkt tema som standard når Nyttårskryss-modus vert aktivert.
 */
export function applyDarkThemeForNyttaar() {
  try {
    localStorage.setItem('ao_theme', 'dark');
  } catch {
    // Ignorer
  }
  try {
    if (typeof window !== 'undefined' && window.__kryssPalette && typeof window.__kryssPalette.setBaseMode === 'function') {
      window.__kryssPalette.setBaseMode('dark');
      return;
    }
  } catch {
    // Fallback under
  }
  if (typeof document !== 'undefined' && document.body) {
    document.body.classList.remove('theme-light', 'theme-clean');
    if (typeof window !== 'undefined' && typeof window.__syncThemeColor === 'function') {
      try { window.__syncThemeColor(); } catch { /* Ignorer */ }
    }
  }
}

/**
 * Lagrar brukaren sitt val for Nyttårskryss-modus.
 * @param {boolean} enabled
 * @param {{ source?: 'prompt'|'settings', applyDarkTheme?: boolean, now?: Date|string|null }} [options]
 * @returns {boolean} Ny aktiv-status
 */
export function setNyttaarModeEnabled(enabled, options = {}) {
  const {
    source = 'settings',
    applyDarkTheme = true,
    now = null,
  } = options;
  const inWindow = isWithinNyttaarWindow(now);

  try {
    if (enabled) {
      // Aktivering gjeld berre innanfor visingsperioden (30.12.2026–03.01.2027)
      // og går automatisk i dvale etter 03.01.2027.
      localStorage.setItem(NYTTAAR_MODE_KEY, 'season');
      if (source === 'prompt') {
        localStorage.setItem(NYTTAAR_PROMPT_ANSWERED_KEY, 'accepted');
      }
    } else {
      localStorage.setItem(NYTTAAR_MODE_KEY, 'off');
      if (source === 'prompt') {
        localStorage.setItem(NYTTAAR_PROMPT_ANSWERED_KEY, 'declined');
      }
    }
  } catch {
    // Ignorer lagringsfeil
  }

  if (enabled && applyDarkTheme && inWindow) {
    applyDarkThemeForNyttaar();
  }

  const active = isNyttaarModeActive(now);
  if (typeof document !== 'undefined' && document.body) {
    document.body.classList.toggle('nyttaar-mode-active', active);
    try {
      document.dispatchEvent(new CustomEvent('kryss:nyttaar-mode-changed', {
        detail: { active, enabled, source },
      }));
    } catch {
      // Ignorer
    }
  }
  return active;
}

/**
 * Nullstiller popup-svaret (nyttig for testing av fyrstegongsvising).
 */
export function resetNyttaarPromptForTesting() {
  try {
    localStorage.removeItem(NYTTAAR_PROMPT_ANSWERED_KEY);
    localStorage.removeItem(NYTTAAR_MODE_KEY);
    localStorage.removeItem(NYTTAAR_REGION_ONBOARDED_KEY);
  } catch {
    // Ignorer
  }
}

export function getSelectedRegion() {
  try {
    const saved = localStorage.getItem(NYTTAAR_REGION_KEY);
    if (saved && VALID_REGIONS.includes(saved)) return saved;
  } catch {
    // Ignorer
  }
  return 'Midthordland';
}

export function setSelectedRegion(region) {
  if (!VALID_REGIONS.includes(region)) return false;
  try {
    localStorage.setItem(NYTTAAR_REGION_KEY, region);
    localStorage.setItem(NYTTAAR_REGION_ONBOARDED_KEY, '1');
  } catch {
    // Ignorer
  }
  if (typeof document !== 'undefined') {
    try {
      document.dispatchEvent(new CustomEvent('kryss:nyttaar-region-changed', { detail: { region } }));
    } catch {
      // Ignorer
    }
  }
  return true;
}
