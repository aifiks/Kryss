/**
 * UI-modul for generelle UI-funksjoner
 */
import { t } from './i18n.js';

/**
 * Flash en knapp med suksessmelding
 * @param {HTMLElement} button - Knappen som skal flashe
 * @param {string} successLabel - Teksten som skal vises
 */
export function flashButton(button, successLabel) {
  if (!button) return;
  
  const labelSpan = button.querySelector('span:last-child');
  if (!labelSpan) return;
  
  const originalText = labelSpan.textContent;
  button.classList.add('btn-success');
  labelSpan.textContent = successLabel;
  
  setTimeout(() => {
    labelSpan.textContent = originalText;
    button.classList.remove('btn-success');
  }, 1200);
}

export const DEFAULT_TOAST_DURATION_MS = 1500;
export const MODE_SPLASH_DURATION_MS = DEFAULT_TOAST_DURATION_MS * 2; // 3000 ms — dobbelt så lenge ved endring av modus

/**
 * Vis toast-melding
 * @param {string} msg - Meldingen som skal vises
 * @param {Object} options - Valgfrie alternativer
 * @param {Function} options.onUndo - Callback for undo-knapp
 * @param {number} options.duration - Varighet i ms (default: 1500)
 * @param {boolean} options.raw - Vis meldingen uten automatisk "registrert"-suffix
 * @param {string} options.borderColor - Overstyr rammefargen (f.eks. advarsel)
 */
export function showToast(msg, options = {}) {
  const { onUndo, duration = DEFAULT_TOAST_DURATION_MS, raw = false, borderColor = null, stor = false } = options;

  // Lyst tema snur fargene i både toast og Angre-knapp. Leses ved hvert kall,
  // siden toast-elementet gjenbrukes på tvers av temabytte.
  const lysttema = document.body.classList.contains('theme-light');

  let toast = document.getElementById('registered-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'registered-toast';
    toast.style.cssText = `
      position: fixed;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%) scale(0.7);
      background: rgba(34,34,34,0.97);
      color: #fff;
      font-size: 1.2em;
      padding: 12px 28px;
      border-radius: 12px;
      border: 2px solid #3b82f6;
      z-index: 9999;
      opacity: 0;
      transition: all 0.4s cubic-bezier(0.34, 1.56, 0.64, 1);
      display: flex;
      align-items: center;
      gap: 16px;
      pointer-events: none;
    `;
    document.body.appendChild(toast);
  }

  // Versjonerte og uversjonerte imports kan gi flere modulinstanser.
  // Timerne må derfor følge det ene DOM-elementet alle instansene bruker.
  const timers = toast._toastTimers ||= { generation: 0 };
  clearTimeout(timers.hide);
  clearTimeout(timers.border);
  const generation = ++timers.generation;

  const isNodeMsg = typeof Node !== 'undefined' && msg instanceof Node;
  const isLongMsg = typeof msg === 'string' && msg.length > 42;
  toast.style.background = lysttema ? 'rgba(255,255,255,0.97)' : 'rgba(34,34,34,0.97)';
  toast.style.color = lysttema ? '#1a1a1a' : '#fff';
  toast.style.boxSizing = 'border-box';
  toast.style.fontSize = stor ? '1.35rem' : (isLongMsg ? '0.94rem' : '1.05rem');
  toast.style.lineHeight = '1.42';
  toast.style.padding = stor ? '18px 24px' : (isLongMsg ? '12px 16px' : '12px 22px');
  toast.style.borderWidth = stor ? '4px' : '2px';
  toast.style.textAlign = stor ? 'center' : '';
  toast.style.width = (onUndo || stor) ? 'max-content' : (isLongMsg ? 'min(calc(100vw - 32px), 380px)' : '');
  toast.style.maxWidth = 'calc(100vw - 24px)';
  toast.style.maxHeight = 'calc(100dvh - 48px)';
  toast.style.overflowY = 'auto';
  toast.style.overflowWrap = 'break-word';
  toast.setAttribute('role', 'status');
  toast.style.visibility = 'visible';
  toast.style.zIndex = onUndo ? '10001' : '9999';

  // Clear existing content
  toast.innerHTML = '';

  // Sett tekst eller DOM-node og border
  if (isNodeMsg) {
    toast.style.borderColor = '#3b82f6';
    toast.appendChild(msg);
  } else {
    const textSpan = document.createElement('span');
    if (raw) {
      textSpan.textContent = msg;
      toast.style.borderColor = '#3b82f6';
    } else if (typeof msg === 'string' && msg.startsWith('Du må')) {
      textSpan.textContent = msg;
      toast.style.borderColor = '#ef4444';
    } else if (typeof msg === 'string' && (msg.startsWith('Slettet') || msg.startsWith('Sletta'))) {
      textSpan.textContent = msg;
      toast.style.borderColor = '#f59e0b';
    } else {
      textSpan.textContent = `${msg} registrert`;
      toast.style.borderColor = '#22c55e';
    }
    toast.appendChild(textSpan);
  }
  // Lar kalleren markere en advarsel (gul) uten å måtte gjette på tekstprefiks
  if (borderColor) toast.style.borderColor = borderColor;

  const isReportPage = Boolean(
    document.body && (
      document.body.classList.contains('page-report')
      || (document.body.classList.contains('layout-tommel')
        && (document.getElementById('art-antall-row')
          || document.getElementById('search')
          || document.querySelector('.felt-search-field')))
    )
  );
  const anchorInMiniMap = Boolean(onUndo || isReportPage);
  const miniMapEl = anchorInMiniMap
    ? (document.getElementById('felt-mini-map-card') || document.querySelector('.felt-location-map-card'))
    : null;
  const miniMapRect = miniMapEl && typeof miniMapEl.getBoundingClientRect === 'function'
    ? miniMapEl.getBoundingClientRect()
    : null;
  const hasVisibleMiniMap = Boolean(miniMapRect && miniMapRect.height > 0);
  const baseTranslate = (!hasVisibleMiniMap && anchorInMiniMap) ? 'translate(-50%, 0)' : 'translate(-50%, -50%)';

  // Legg til undo-knapp hvis onUndo er gitt
  let undoBtn = null;
  if (onUndo) {
    undoBtn = document.createElement('button');
    undoBtn.textContent = t('ui.toast.undo');
    undoBtn.type = 'button';
    const undoBg = lysttema ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.2)';
    const undoBgAktiv = lysttema ? 'rgba(0,0,0,0.18)' : 'rgba(255,255,255,0.3)';
    undoBtn.style.cssText = `
      background: ${undoBg};
      border: 1px solid ${lysttema ? 'rgba(0,0,0,0.3)' : 'rgba(255,255,255,0.3)'};
      color: ${lysttema ? '#1a1a1a' : '#fff'};
      padding: 8px 12px;
      min-height: 44px;
      flex-shrink: 0;
      border-radius: 6px;
      cursor: pointer;
      font-size: 0.9em;
      font-weight: 600;
      transition: all 0.15s;
      pointer-events: auto;
    `;
    undoBtn.addEventListener('mousedown', () => {
      undoBtn.style.background = undoBgAktiv;
    });
    undoBtn.addEventListener('mouseup', () => {
      undoBtn.style.background = undoBg;
    });
    undoBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (generation !== timers.generation || undoBtn.disabled) return;
      clearTimeout(timers.hide);
      clearTimeout(timers.border);
      ++timers.generation;
      undoBtn.disabled = true;
      undoBtn.style.pointerEvents = 'none';
      toast.style.opacity = '0';
      toast.style.visibility = 'hidden';
      toast.style.transform = `${baseTranslate} scale(0.95)`;
      // Callbacken kan selv vise en ny toast, f.eks. ved lagringsfeil.
      onUndo();
    });
    toast.appendChild(undoBtn);
  }

  // På rapporteringssida og ved Angra-toast: legg toasten i minikartet under
  // toppheader og lokalitetsnamnet (og godt over søkefeltet/arbeidsområdet).
  // På undersider utan søkefelt (t.d. Fellestur): sentrer trygt i synleg viewport
  // så lange meldingar aldri blir klipte i toppkanten.
  toast.style.transformOrigin = (!hasVisibleMiniMap && anchorInMiniMap) ? 'center top' : 'center center';
  if (hasVisibleMiniMap) {
    const locPinned = document.getElementById('loc-pinned');
    const emptySiteCard = document.querySelector('.felt-site-empty-card');
    const pinnedEl = (locPinned && locPinned.style.display !== 'none') ? locPinned : emptySiteCard;
    const pinnedRect = pinnedEl && pinnedEl.style.display !== 'none' && typeof pinnedEl.getBoundingClientRect === 'function'
      ? pinnedEl.getBoundingClientRect()
      : null;
    const bandTop = pinnedRect && pinnedRect.height > 0 && pinnedRect.bottom > miniMapRect.top && pinnedRect.bottom < miniMapRect.bottom - 20
      ? pinnedRect.bottom
      : miniMapRect.top;
    const centerY = Math.round((bandTop + miniMapRect.bottom) / 2);
    toast.style.top = `${Math.max(56, centerY)}px`;
  } else if (anchorInMiniMap) {
    const headerEl = document.querySelector('.app-header');
    const headerRect = headerEl && typeof headerEl.getBoundingClientRect === 'function'
      ? headerEl.getBoundingClientRect()
      : null;
    const hasNyttaarTicker = Boolean(document.body && document.body.classList.contains('nyttaar-ticker-visible'));
    const vvOffsetTop = window.visualViewport && window.visualViewport.offsetTop > 0
      ? Math.round(window.visualViewport.offsetTop)
      : 0;
    if (headerRect && headerRect.bottom > 0) {
      toast.style.top = `${Math.round(headerRect.bottom + 56)}px`;
    } else {
      const baseTopPx = 104 + vvOffsetTop;
      toast.style.top = hasNyttaarTicker
        ? `calc(${baseTopPx}px + var(--nyttaar-ticker-h, 38px) + env(safe-area-inset-top, 0px))`
        : `calc(${baseTopPx}px + env(safe-area-inset-top, 0px))`;
    }
  } else if (window.visualViewport) {
    const vv = window.visualViewport;
    toast.style.top = `${Math.round(vv.offsetTop + vv.height / 2)}px`;
  } else {
    toast.style.top = '50%';
  }

  // Reset
  toast.style.transform = `${baseTranslate} scale(0.7)`;
  toast.style.opacity = '0';
  toast.style.boxShadow = '0 0 0 0px rgba(34, 197, 94, 0)';

  // Trigger animasjon på neste frame
  requestAnimationFrame(() => {
    if (generation !== timers.generation) return;
    toast.style.transform = `${baseTranslate} scale(1)`;
    toast.style.opacity = '1';
    toast.style.boxShadow = '0 0 0 20px rgba(34, 197, 94, 0), 0 8px 32px rgba(0,0,0,0.3)';
  });

  // Fade ut
  timers.hide = setTimeout(() => {
    if (generation !== timers.generation) return;
    if (undoBtn) {
      undoBtn.disabled = true;
      undoBtn.style.pointerEvents = 'none';
    }
    toast.style.opacity = '0';
    toast.style.transform = `${baseTranslate} scale(0.95)`;
    timers.border = setTimeout(() => {
      if (generation !== timers.generation) return;
      toast.style.visibility = 'hidden';
      toast.style.borderColor = '#3b82f6';
    }, 400);
  }, duration);
}

/**
 * Sett status på søkefelt
 * @param {HTMLElement} statusDot - Status-prikk element
 * @param {HTMLElement} statusText - Status-tekst element
 * @param {string} mode - Modus: 'idle', 'loading', 'error'
 * @param {string} text - Teksten som skal vises
 */
export function setStatus(statusDot, statusText, mode, text, html) {
  if (html) {
    statusText.innerHTML = html;
  } else {
    statusText.textContent = text;
  }
  
  if (mode === 'idle') {
    statusDot.style.background = '#22c55e';
    statusDot.style.boxShadow = '0 0 0 6px rgba(34, 197, 94, 0.16)';
  } else if (mode === 'loading') {
    statusDot.style.background = '#fbbf24';
    statusDot.style.boxShadow = '0 0 0 6px rgba(251, 191, 36, 0.24)';
  } else {
    statusDot.style.background = '#ef4444';
    statusDot.style.boxShadow = '0 0 0 6px rgba(239, 68, 68, 0.27)';
  }
}

/**
 * Sett lokasjonsstatus
 * @param {HTMLElement} locDot - Lokasjon-prikk element
 * @param {HTMLElement} locText - Lokasjon-tekst element
 * @param {string} mode - Modus: 'ok', 'error', 'idle', 'pending'
 * @param {string} text - Teksten som skal vises
 */
export function setLocationStatus(locDot, locText, mode, text) {
  let displayText = text;

  if (locText) {
    // Legg til klokkeslett kun når ferdig (ok) eller feilet (error), ikke under lasting (pending)
    if (mode === 'ok' || mode === 'error') {
      const now = new Date();
      const timeStr = now.toLocaleTimeString('nb-NO', { hour: '2-digit', minute: '2-digit' });
      displayText = `${text} (${t('ui.location.time_prefix')} ${timeStr})`;
    }
    locText.textContent = displayText;
    if (mode !== 'ok') {
      locText.removeAttribute('title');
    }
  }

  // Lagre status til localStorage for å bevare ved navigasjon
  try {
    localStorage.setItem('locationStatus', JSON.stringify({ mode, text: displayText }));
  } catch (e) {
    // Ignorer localStorage-feil
  }

  if (!locDot) return;

  if (mode === 'ok') {
    locDot.style.background = '#22c55e';
  } else if (mode === 'error') {
    locDot.style.background = '#ef4444';
  } else {
    locDot.style.background = '#6b7280';
  }

  // "Pending" er nå det eneste tilfellet der en aktiv henting pågår — pulserer
  // prikken som en enkel spinner, viktig når en liste allerede vises (se
  // expandLocation() i main.js) og brukeren ellers ikke har noe visuelt tegn
  // på at noe skjer i bakgrunnen.
  locDot.classList.toggle('pending', mode === 'pending');
}

/**
 * Haversine-formel for å beregne avstand mellom to koordinater
 * @param {number} lat1 - Breddegrad 1
 * @param {number} lon1 - Lengdegrad 1
 * @param {number} lat2 - Breddegrad 2
 * @param {number} lon2 - Lengdegrad 2
 * @returns {number} - Avstand i meter
 */
/**
 * Vis modal dialog når brukeren trykker på en funksjon som er deaktivert i offline-modus
 * @param {string} [tittel='Ikke tilgjengelig i offline-modus!']
 * @param {string} [melding='Denne funksjonen krever nettverkstilkobling og kan ikke brukes mens du er i offline-modus.']
 */
export function showOfflineNotAvailableDialog(
  tittel = t('offline_dialog.title'),
  melding = t('offline_dialog.body')
) {
  // Fjern eventuell eksisterende dialog først
  const eksisterende = document.getElementById('offline-not-available-modal');
  if (eksisterende) eksisterende.remove();

  const lysttema = document.body && document.body.classList.contains('theme-light');

  const overlay = document.createElement('div');
  overlay.id = 'offline-not-available-modal';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-labelledby', 'offline-modal-title');
  Object.assign(overlay.style, {
    position: 'fixed',
    inset: '0',
    zIndex: '10000',
    background: 'rgba(0, 0, 0, 0.55)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '16px',
    animation: 'fade-in 0.15s ease-out',
  });

  const box = document.createElement('div');
  Object.assign(box.style, {
    background: lysttema ? '#ffffff' : 'var(--card-bg, #1e293b)',
    color: lysttema ? '#1a1a1a' : 'var(--text, #e5e7eb)',
    borderRadius: '14px',
    padding: '22px 20px 18px',
    maxWidth: '380px',
    width: '100%',
    boxShadow: '0 12px 36px rgba(0, 0, 0, 0.4)',
    border: `1px solid ${lysttema ? '#e2e8f0' : 'rgba(148, 163, 184, 0.25)'}`,
    textAlign: 'center',
  });

  const iconEl = document.createElement('div');
  iconEl.textContent = '📴';
  iconEl.style.fontSize = '2.2rem';
  iconEl.style.marginBottom = '8px';
  iconEl.setAttribute('aria-hidden', 'true');

  const titleEl = document.createElement('h3');
  titleEl.id = 'offline-modal-title';
  titleEl.textContent = tittel;
  Object.assign(titleEl.style, {
    margin: '0 0 10px 0',
    fontSize: '1.1rem',
    fontWeight: '700',
    lineHeight: '1.3',
  });

  const msgEl = document.createElement('p');
  msgEl.textContent = melding;
  Object.assign(msgEl.style, {
    margin: '0 0 18px 0',
    fontSize: '0.88rem',
    color: lysttema ? '#475569' : 'var(--muted, #9ca3af)',
    lineHeight: '1.45',
  });

  const okBtn = document.createElement('button');
  okBtn.type = 'button';
  okBtn.id = 'offline-modal-ok-btn';
  okBtn.textContent = 'OK';
  Object.assign(okBtn.style, {
    width: '100%',
    padding: '11px 16px',
    borderRadius: '8px',
    border: 'none',
    background: 'var(--accent, #3b82f6)',
    color: '#ffffff',
    fontSize: '0.95rem',
    fontWeight: '600',
    cursor: 'pointer',
    transition: 'opacity 0.15s',
  });

  box.appendChild(iconEl);
  box.appendChild(titleEl);
  box.appendChild(msgEl);
  box.appendChild(okBtn);
  overlay.appendChild(box);
  document.body.appendChild(overlay);

  const lukk = () => overlay.remove();
  okBtn.addEventListener('click', lukk);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) lukk();
  });

  const onKey = (e) => {
    if (e.key === 'Escape' || e.key === 'Enter') {
      window.removeEventListener('keydown', onKey);
      lukk();
    }
  };
  window.addEventListener('keydown', onKey);

  // Gi fokus til OK-knappen
  try {
    okBtn.focus();
  } catch (_) {}

  return overlay;
}

/**
 * Vis eit modalt varselvindauge med OK-knapp som må trykkjast på for å lukka
 * (eller Escape/Enter på tastatur). Klikk på bakgrunnen lukkar ikkje som standard.
 * @param {object} [opts]
 * @param {string} [opts.id='kryss-notice-modal']
 * @param {string} [opts.icon='ℹ️']
 * @param {string} [opts.title='']
 * @param {string} [opts.message='']
 * @param {string} [opts.okText]
 * @param {boolean} [opts.closeOnBackdrop=false]
 * @param {Function|null} [opts.onClose=null]
 * @param {AbortSignal|null} [opts.signal=null]
 */
export function showNoticeDialog({
  id = 'kryss-notice-modal',
  icon = 'ℹ️',
  title = '',
  message = '',
  okText = t('common.ok'),
  closeOnBackdrop = false,
  onClose = null,
  signal = null,
} = {}) {
  if (signal && signal.aborted) {
    if (typeof onClose === 'function') onClose();
    return null;
  }

  const eksisterende = document.getElementById(id);
  if (eksisterende) {
    if (typeof eksisterende.close === 'function' && eksisterende.open) {
      try { eksisterende.close(); } catch (_) {}
    }
    eksisterende.remove();
  }

  const lysttema = document.body && document.body.classList.contains('theme-light');
  const titleId = `${id}-title`;

  // Bruker native <dialog> med showModal() slik at varselet legg seg i
  // top layer framfor andre modale dialogar (t.d. «Overfør arbeidslista»).
  const overlay = document.createElement('dialog');
  overlay.id = id;
  overlay.className = 'kryss-notice-dialog';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  if (title) overlay.setAttribute('aria-labelledby', titleId);
  Object.assign(overlay.style, {
    position: 'fixed',
    inset: '0',
    width: '100%',
    height: '100%',
    maxWidth: 'none',
    maxHeight: 'none',
    margin: '0',
    border: 'none',
    boxSizing: 'border-box',
    overflow: 'auto',
    zIndex: '10000',
    background: 'rgba(0, 0, 0, 0.55)',
    color: 'inherit',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '16px',
    animation: 'fade-in 0.15s ease-out',
  });

  const box = document.createElement('div');
  Object.assign(box.style, {
    background: lysttema ? '#ffffff' : 'var(--card-bg, #1e293b)',
    color: lysttema ? '#1a1a1a' : 'var(--text, #e5e7eb)',
    borderRadius: '14px',
    padding: '22px 20px 18px',
    maxWidth: '380px',
    width: '100%',
    boxShadow: '0 12px 36px rgba(0, 0, 0, 0.4)',
    border: `1px solid ${lysttema ? '#e2e8f0' : 'rgba(148, 163, 184, 0.25)'}`,
    textAlign: 'center',
  });

  if (icon) {
    const iconEl = document.createElement('div');
    iconEl.textContent = icon;
    iconEl.style.fontSize = '2.2rem';
    iconEl.style.marginBottom = '8px';
    iconEl.setAttribute('aria-hidden', 'true');
    box.appendChild(iconEl);
  }

  if (title) {
    const titleEl = document.createElement('h3');
    titleEl.id = titleId;
    titleEl.textContent = title;
    Object.assign(titleEl.style, {
      margin: '0 0 10px 0',
      fontSize: '1.1rem',
      fontWeight: '700',
      lineHeight: '1.3',
    });
    box.appendChild(titleEl);
  }

  const msgEl = document.createElement('p');
  msgEl.textContent = message;
  Object.assign(msgEl.style, {
    margin: '0 0 18px 0',
    fontSize: '0.92rem',
    color: lysttema ? '#334155' : 'var(--text, #e5e7eb)',
    lineHeight: '1.45',
  });
  box.appendChild(msgEl);

  const okBtn = document.createElement('button');
  okBtn.type = 'button';
  okBtn.id = `${id}-ok-btn`;
  okBtn.textContent = okText || 'OK';
  Object.assign(okBtn.style, {
    width: '100%',
    minHeight: '44px',
    padding: '11px 16px',
    borderRadius: '8px',
    border: 'none',
    background: 'var(--accent, #3b82f6)',
    color: '#ffffff',
    fontSize: '0.95rem',
    fontWeight: '600',
    cursor: 'pointer',
    transition: 'opacity 0.15s',
  });
  box.appendChild(okBtn);
  overlay.appendChild(box);
  document.body.appendChild(overlay);
  if (typeof overlay.showModal === 'function') {
    try {
      overlay.showModal();
    } catch (_) {
      overlay.setAttribute('open', '');
    }
  } else {
    overlay.setAttribute('open', '');
  }

  let done = false;
  const onKey = (e) => {
    if (e.key === 'Escape' || e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      lukk();
    }
  };
  const onCancel = (e) => {
    e.preventDefault();
    lukk();
  };
  const onAbort = () => lukk();

  function lukk() {
    if (done) return;
    done = true;
    window.removeEventListener('keydown', onKey);
    overlay.removeEventListener('cancel', onCancel);
    if (signal) signal.removeEventListener('abort', onAbort);
    if (typeof overlay.close === 'function' && overlay.open) {
      try {
        overlay.close();
      } catch (_) {}
    }
    overlay.remove();
    if (typeof onClose === 'function') onClose();
  }

  okBtn.addEventListener('click', lukk);
  if (closeOnBackdrop) {
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) lukk();
    });
  }
  overlay.addEventListener('cancel', onCancel);
  if (signal) signal.addEventListener('abort', onAbort, { once: true });
  window.addEventListener('keydown', onKey);

  try {
    okBtn.focus();
  } catch (_) {}

  return overlay;
}

const EXIT_MODAL_ID = 'kryss-exit-modal';
const EXIT_GUARD_KEY = 'kryssExitGuard';

/**
 * Viser eit pop-up-vindu som spør om brukaren ønskjer å avslutta appen,
 * og minner om at observasjonane uansett ligg trygt lagra på telefonen.
 *
 * @param {object} [opts]
 * @param {Function} [opts.onStay]
 * @param {Function} [opts.onExit]
 * @returns {HTMLElement}
 */
export function showExitConfirmDialog({ onStay = null, onExit = null } = {}) {
  const eksisterende = document.getElementById(EXIT_MODAL_ID);
  if (eksisterende) return eksisterende;

  const lysttema = document.body && document.body.classList.contains('theme-light');
  const titleId = `${EXIT_MODAL_ID}-title`;
  const descId = `${EXIT_MODAL_ID}-desc`;

  const overlay = document.createElement('div');
  overlay.id = EXIT_MODAL_ID;
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-labelledby', titleId);
  overlay.setAttribute('aria-describedby', descId);
  Object.assign(overlay.style, {
    position: 'fixed',
    inset: '0',
    zIndex: '10050',
    background: 'rgba(0, 0, 0, 0.55)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '16px',
  });

  const box = document.createElement('div');
  Object.assign(box.style, {
    background: lysttema ? '#ffffff' : 'var(--felt-surface, var(--card-bg, #1e293b))',
    color: lysttema ? '#141412' : 'var(--felt-ink, var(--text, #e5e7eb))',
    borderRadius: '16px',
    padding: '22px 20px 18px',
    maxWidth: '380px',
    width: '100%',
    boxShadow: '0 14px 40px rgba(0, 0, 0, 0.42)',
    border: `1px solid ${lysttema ? '#e2e8f0' : 'var(--felt-border-strong, rgba(148, 163, 184, 0.28))'}`,
    boxSizing: 'border-box',
  });

  const titleEl = document.createElement('h3');
  titleEl.id = titleId;
  titleEl.textContent = t('ui.exit.title');
  Object.assign(titleEl.style, {
    margin: '0 0 10px 0',
    fontSize: '1.12rem',
    fontWeight: '700',
    lineHeight: '1.3',
  });
  box.appendChild(titleEl);

  const msgEl = document.createElement('p');
  msgEl.id = descId;
  msgEl.textContent = t('ui.exit.message');
  Object.assign(msgEl.style, {
    margin: '0 0 20px 0',
    fontSize: '0.94rem',
    color: lysttema ? '#334155' : 'var(--felt-ink-secondary, var(--text, #e5e7eb))',
    lineHeight: '1.5',
  });
  box.appendChild(msgEl);

  const actions = document.createElement('div');
  Object.assign(actions.style, {
    display: 'flex',
    gap: '10px',
    flexWrap: 'wrap',
  });

  const stayBtn = document.createElement('button');
  stayBtn.type = 'button';
  stayBtn.id = `${EXIT_MODAL_ID}-stay-btn`;
  stayBtn.textContent = t('ui.exit.stay');
  Object.assign(stayBtn.style, {
    flex: '1 1 130px',
    minHeight: '48px',
    padding: '10px 16px',
    borderRadius: '10px',
    border: 'none',
    background: 'var(--felt-cta, var(--accent, #3b82f6))',
    color: 'var(--felt-cta-ink, #ffffff)',
    fontSize: '0.95rem',
    fontWeight: '700',
    cursor: 'pointer',
  });

  const exitBtn = document.createElement('button');
  exitBtn.type = 'button';
  exitBtn.id = `${EXIT_MODAL_ID}-exit-btn`;
  exitBtn.textContent = t('ui.exit.confirm');
  Object.assign(exitBtn.style, {
    flex: '1 1 130px',
    minHeight: '48px',
    padding: '10px 16px',
    borderRadius: '10px',
    border: `1px solid ${lysttema ? '#cbd5e1' : 'var(--felt-border-strong, rgba(148, 163, 184, 0.35))'}`,
    background: lysttema ? '#f1f5f9' : 'var(--felt-subtle, rgba(148, 163, 184, 0.14))',
    color: lysttema ? '#141412' : 'var(--felt-ink, var(--text, #e5e7eb))',
    fontSize: '0.95rem',
    fontWeight: '600',
    cursor: 'pointer',
  });

  actions.appendChild(stayBtn);
  actions.appendChild(exitBtn);
  box.appendChild(actions);
  overlay.appendChild(box);
  document.body.appendChild(overlay);

  let closed = false;
  const onKey = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      lukk(false);
    }
  };

  function lukk(skalAvslutta) {
    if (closed) return;
    closed = true;
    window.removeEventListener('keydown', onKey);
    overlay.remove();
    if (skalAvslutta) {
      if (typeof onExit === 'function') onExit();
    } else if (typeof onStay === 'function') {
      onStay();
    }
  }

  stayBtn.addEventListener('click', () => lukk(false));
  exitBtn.addEventListener('click', () => lukk(true));
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) lukk(false);
  });
  window.addEventListener('keydown', onKey);

  try {
    stayBtn.focus();
  } catch (_) {}

  return overlay;
}

/**
 * Fangar tilbakeknappen på Android på rapporteringsbiletet og spør brukaren
 * om hen ønskjer å avslutta appen, med påminning om at observasjonane ligg
 * trygt lagra på telefonen.
 *
 * @param {{ win?: Window }} [opts]
 * @returns {Function} oppryddingsfunksjon
 */
export function initAndroidExitConfirm({ win = window } = {}) {
  const ua = (win.navigator && win.navigator.userAgent) || '';
  if (!/Android/i.test(ua) || !win.history || typeof win.history.pushState !== 'function') {
    return () => {};
  }

  let guardArmed = false;
  let exiting = false;

  function pushGuard() {
    if (exiting || guardArmed) return;
    try {
      const prev = win.history.state && typeof win.history.state === 'object' ? win.history.state : {};
      win.history.pushState({ ...prev, [EXIT_GUARD_KEY]: true }, '', win.location.href);
      guardArmed = true;
    } catch (_) {}
  }

  function removeDialogIfOpen() {
    const existing = win.document.getElementById(EXIT_MODAL_ID);
    if (existing) existing.remove();
  }

  function onPopState() {
    if (exiting || !guardArmed) return;
    guardArmed = false;
    // Dersom tastaturet er ope, lukkar me det fyrst i staden for å spørja om avslutting.
    const CustomEventCtor = win.CustomEvent || (typeof CustomEvent === 'function' ? CustomEvent : null);
    if (CustomEventCtor && win.document && typeof win.document.dispatchEvent === 'function') {
      const ev = new CustomEventCtor('felt:lukk-tastatur', { cancelable: true });
      const notCancelled = win.document.dispatchEvent(ev);
      if (ev.defaultPrevented || notCancelled === false) {
        pushGuard();
        return;
      }
    }
    showExitConfirmDialog({
      onStay: () => {
        pushGuard();
      },
      onExit: () => {
        exiting = true;
        try {
          win.history.back();
        } catch (_) {}
        try {
          win.close();
        } catch (_) {}
      },
    });
  }

  function onPageHide() {
    removeDialogIfOpen();
    exiting = false;
  }

  // Sikrar vakt-oppføring både ved oppstart og ved fyrste brukarhandling
  // (moderne Android Chrome kan krevja brukarinteraksjon før popstate blir fanga).
  function onFirstInteraction() {
    if (!guardArmed && !exiting && !win.document.getElementById(EXIT_MODAL_ID)) {
      pushGuard();
    }
  }

  pushGuard();
  win.addEventListener('popstate', onPopState);
  win.addEventListener('pagehide', onPageHide);
  win.document.addEventListener('pointerdown', onFirstInteraction, { passive: true });
  win.document.addEventListener('keydown', onFirstInteraction, { passive: true });

  return () => {
    win.removeEventListener('popstate', onPopState);
    win.removeEventListener('pagehide', onPageHide);
    win.document.removeEventListener('pointerdown', onFirstInteraction);
    win.document.removeEventListener('keydown', onFirstInteraction);
    removeDialogIfOpen();
  };
}

/**
 * Felles in-app stadfestingsdialog som erstattar nettlesaren sin `confirm()`.
 * Plasserer alltid den trygge/avbrytande knappen til venstre og
 * stadfestingsknappen til høgre, i tråd med plattformstandarden på mobil.
 *
 * @param {object} opts
 * @param {string} [opts.id='kryss-confirm-modal']
 * @param {string} [opts.title='']
 * @param {string} [opts.message='']
 * @param {string} [opts.confirmText]
 * @param {string} [opts.cancelText]
 * @param {boolean} [opts.danger=false]
 * @param {AbortSignal|null} [opts.signal=null]
 * @returns {Promise<boolean>}
 */
export function showConfirmDialog({
  id = 'kryss-confirm-modal',
  title = '',
  message = '',
  confirmText = t('common.ok'),
  cancelText = t('common.cancel'),
  danger = false,
  signal = null,
} = {}) {
  if (signal && signal.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const eksisterende = document.getElementById(id);
    if (eksisterende) {
      if (typeof eksisterende.close === 'function' && eksisterende.open) {
        try { eksisterende.close(); } catch (_) {}
      }
      eksisterende.remove();
    }

    const lysttema = document.body && document.body.classList.contains('theme-light');
    const titleId = `${id}-title`;
    const descId = `${id}-desc`;

    // Bruker native <dialog> med showModal() slik at stadfestinga legg seg i
    // top layer framfor andre modale dialogar (t.d. «Overfør arbeidslista»).
    const overlay = document.createElement('dialog');
    overlay.id = id;
    overlay.className = 'kryss-confirm-dialog';
    overlay.setAttribute('aria-modal', 'true');
    if (title) overlay.setAttribute('aria-labelledby', titleId);
    if (message) overlay.setAttribute('aria-describedby', descId);
    Object.assign(overlay.style, {
      position: 'fixed',
      inset: '0',
      width: '100%',
      height: '100%',
      maxWidth: 'none',
      maxHeight: 'none',
      margin: '0',
      border: 'none',
      boxSizing: 'border-box',
      overflow: 'auto',
      zIndex: '10050',
      background: 'rgba(0, 0, 0, 0.55)',
      color: 'inherit',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '16px',
    });

    const box = document.createElement('div');
    Object.assign(box.style, {
      background: lysttema ? '#ffffff' : 'var(--felt-surface, var(--card-bg, #1e293b))',
      color: lysttema ? '#141412' : 'var(--felt-ink, var(--text, #e5e7eb))',
      borderRadius: '16px',
      padding: '22px 20px 18px',
      maxWidth: '390px',
      width: '100%',
      boxShadow: '0 14px 40px rgba(0, 0, 0, 0.42)',
      border: `1px solid ${lysttema ? '#e2e8f0' : 'var(--felt-border-strong, rgba(148, 163, 184, 0.28))'}`,
      boxSizing: 'border-box',
    });

    if (title) {
      const titleEl = document.createElement('h3');
      titleEl.id = titleId;
      titleEl.textContent = title;
      Object.assign(titleEl.style, {
        margin: '0 0 10px 0',
        fontSize: '1.1rem',
        fontWeight: '700',
        lineHeight: '1.3',
      });
      box.appendChild(titleEl);
    }

    if (message) {
      const msgEl = document.createElement('p');
      msgEl.id = descId;
      msgEl.textContent = message;
      Object.assign(msgEl.style, {
        margin: '0 0 20px 0',
        fontSize: '0.94rem',
        color: lysttema ? '#334155' : 'var(--felt-ink-secondary, var(--text, #e5e7eb))',
        lineHeight: '1.5',
        whiteSpace: 'pre-line',
        overflowWrap: 'anywhere',
      });
      box.appendChild(msgEl);
    }

    const actions = document.createElement('div');
    Object.assign(actions.style, {
      display: 'flex',
      gap: '10px',
      flexWrap: 'wrap',
    });

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.id = `${id}-cancel-btn`;
    cancelBtn.dataset.confirmAction = 'cancel';
    cancelBtn.textContent = cancelText;
    Object.assign(cancelBtn.style, {
      flex: '1 1 120px',
      minHeight: '48px',
      padding: '10px 14px',
      borderRadius: '10px',
      border: `1px solid ${lysttema ? '#cbd5e1' : 'var(--felt-border-strong, rgba(148, 163, 184, 0.35))'}`,
      background: lysttema ? '#f1f5f9' : 'var(--felt-subtle, rgba(148, 163, 184, 0.14))',
      color: lysttema ? '#141412' : 'var(--felt-ink, var(--text, #e5e7eb))',
      fontSize: '0.95rem',
      fontWeight: '600',
      cursor: 'pointer',
    });

    const confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.id = `${id}-ok-btn`;
    confirmBtn.dataset.confirmAction = 'ok';
    confirmBtn.textContent = confirmText;
    Object.assign(confirmBtn.style, {
      flex: '1 1 120px',
      minHeight: '48px',
      padding: '10px 14px',
      borderRadius: '10px',
      border: 'none',
      background: danger ? '#dc2626' : 'var(--felt-cta, var(--accent, #3b82f6))',
      color: danger ? '#ffffff' : 'var(--felt-cta-ink, #ffffff)',
      fontSize: '0.95rem',
      fontWeight: '700',
      cursor: 'pointer',
    });

    actions.appendChild(cancelBtn);
    actions.appendChild(confirmBtn);
    box.appendChild(actions);
    overlay.appendChild(box);
    document.body.appendChild(overlay);
    if (typeof overlay.showModal === 'function') {
      try {
        overlay.showModal();
      } catch (_) {
        overlay.setAttribute('open', '');
      }
    } else {
      overlay.setAttribute('open', '');
    }

    let done = false;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        lukk(false);
      }
    };
    const onCancel = (e) => {
      e.preventDefault();
      lukk(false);
    };
    const onAbort = () => lukk(false);

    function lukk(ok) {
      if (done) return;
      done = true;
      window.removeEventListener('keydown', onKey);
      overlay.removeEventListener('cancel', onCancel);
      if (signal) signal.removeEventListener('abort', onAbort);
      if (typeof overlay.close === 'function' && overlay.open) {
        try {
          overlay.close();
        } catch (_) {}
      }
      overlay.remove();
      resolve(ok);
    }

    cancelBtn.addEventListener('click', () => lukk(false));
    confirmBtn.addEventListener('click', () => lukk(true));
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) lukk(false);
    });
    overlay.addEventListener('cancel', onCancel);
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    window.addEventListener('keydown', onKey);

    try {
      (danger ? cancelBtn : confirmBtn).focus({ preventScroll: true });
    } catch (_) {}
  });
}

/**
 * In-app valdialog med fleire tydelege handlingsknappar (t.d. når brukaren
 * forlet ein fellestur frå rapporteringsbiletet og kan velja å kopiera
 * lista, forlata utan kopi, eller avbryta).
 *
 * @param {object} opts
 * @param {string} [opts.id='kryss-choice-modal']
 * @param {string} [opts.title='']
 * @param {string} [opts.message='']
 * @param {Array<{ value: string, label: string, variant?: 'primary' | 'danger' | 'cancel' }>} opts.choices
 * @returns {Promise<string|null>}
 */
export function showChoiceDialog({
  id = 'kryss-choice-modal',
  title = '',
  message = '',
  choices = [],
} = {}) {
  return new Promise((resolve) => {
    const eksisterende = document.getElementById(id);
    if (eksisterende) eksisterende.remove();

    const lysttema = document.body && document.body.classList.contains('theme-light');
    const titleId = `${id}-title`;
    const descId = `${id}-desc`;

    const overlay = document.createElement('div');
    overlay.id = id;
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    if (title) overlay.setAttribute('aria-labelledby', titleId);
    if (message) overlay.setAttribute('aria-describedby', descId);
    Object.assign(overlay.style, {
      position: 'fixed',
      inset: '0',
      zIndex: '10050',
      background: 'rgba(0, 0, 0, 0.55)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '16px',
    });

    const box = document.createElement('div');
    Object.assign(box.style, {
      background: lysttema ? '#ffffff' : 'var(--felt-surface, var(--card-bg, #1e293b))',
      color: lysttema ? '#141412' : 'var(--felt-ink, var(--text, #e5e7eb))',
      borderRadius: '16px',
      padding: '22px 20px 18px',
      maxWidth: '390px',
      width: '100%',
      boxShadow: '0 14px 40px rgba(0, 0, 0, 0.42)',
      border: `1px solid ${lysttema ? '#e2e8f0' : 'var(--felt-border-strong, rgba(148, 163, 184, 0.28))'}`,
      boxSizing: 'border-box',
    });

    if (title) {
      const titleEl = document.createElement('h3');
      titleEl.id = titleId;
      titleEl.textContent = title;
      Object.assign(titleEl.style, {
        margin: '0 0 10px 0',
        fontSize: '1.1rem',
        fontWeight: '700',
        lineHeight: '1.3',
      });
      box.appendChild(titleEl);
    }

    if (message) {
      const msgEl = document.createElement('p');
      msgEl.id = descId;
      msgEl.textContent = message;
      Object.assign(msgEl.style, {
        margin: '0 0 18px 0',
        fontSize: '0.94rem',
        color: lysttema ? '#334155' : 'var(--felt-ink-secondary, var(--text, #e5e7eb))',
        lineHeight: '1.5',
        whiteSpace: 'pre-line',
      });
      box.appendChild(msgEl);
    }

    const actions = document.createElement('div');
    Object.assign(actions.style, {
      display: 'flex',
      flexDirection: 'column',
      gap: '10px',
    });

    let done = false;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        lukk(null);
      }
    };

    function lukk(val) {
      if (done) return;
      done = true;
      window.removeEventListener('keydown', onKey);
      overlay.remove();
      resolve(val);
    }

    let firstFocus = null;
    for (const choice of choices) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.choiceValue = choice.value;
      btn.textContent = choice.label;
      const isPrimary = choice.variant === 'primary';
      const isDanger = choice.variant === 'danger';
      Object.assign(btn.style, {
        width: '100%',
        minHeight: '48px',
        padding: '10px 16px',
        borderRadius: '10px',
        border: isPrimary || isDanger
          ? 'none'
          : `1px solid ${lysttema ? '#cbd5e1' : 'var(--felt-border-strong, rgba(148, 163, 184, 0.35))'}`,
        background: isPrimary
          ? 'var(--felt-cta, var(--accent, #3b82f6))'
          : isDanger
            ? '#dc2626'
            : (lysttema ? '#f1f5f9' : 'var(--felt-subtle, rgba(148, 163, 184, 0.14))'),
        color: isPrimary
          ? 'var(--felt-cta-ink, #ffffff)'
          : isDanger
            ? '#ffffff'
            : (lysttema ? '#141412' : 'var(--felt-ink, var(--text, #e5e7eb))'),
        fontSize: '0.95rem',
        fontWeight: isPrimary ? '700' : '600',
        cursor: 'pointer',
      });
      btn.addEventListener('click', () => lukk(choice.value));
      actions.appendChild(btn);
      if (choice.variant === 'cancel' || !firstFocus) {
        if (choice.variant === 'cancel') firstFocus = btn;
        else if (!firstFocus) firstFocus = btn;
      }
    }

    box.appendChild(actions);
    overlay.appendChild(box);
    document.body.appendChild(overlay);

    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) lukk(null);
    });
    window.addEventListener('keydown', onKey);

    try {
      firstFocus?.focus({ preventScroll: true });
    } catch (_) {}
  });
}

// Re-eksporter haversine fra utils for bakoverkompatibilitet
export { haversine } from './utils.js';

