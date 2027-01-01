import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { showToast, showNoticeDialog, showConfirmDialog, showChoiceDialog, initAndroidExitConfirm, haversine, setLocationStatus, DEFAULT_TOAST_DURATION_MS, MODE_SPLASH_DURATION_MS } from '../../public/js/ui.js';

describe('toast med angre', () => {
  beforeEach(() => { vi.useFakeTimers(); document.body.innerHTML = ''; });
  afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

  it('holder ny registrering synlig i egne 2500 ms etter en rask forrige melding', () => {
    showToast('Første', { raw: true, duration: 2500, onUndo: vi.fn() });
    vi.advanceTimersByTime(2000);
    showToast('Andre', { raw: true, duration: 2500, onUndo: vi.fn() });
    vi.advanceTimersByTime(600);
    const toast = document.getElementById('registered-toast');
    expect(toast.style.opacity).toBe('1');
    expect(toast.querySelector('button').disabled).toBe(false);
    vi.advanceTimersByTime(1900);
    expect(toast.style.opacity).toBe('0');
    expect(toast.querySelector('button').disabled).toBe(true);
  });

  it('lar ikke en utløpt, usynlig knapp angre', () => {
    const angre = vi.fn();
    showToast('Funn', { raw: true, duration: 2500, onUndo: angre });
    const knapp = document.querySelector('#registered-toast button');
    vi.advanceTimersByTime(2500); knapp.click();
    expect(angre).not.toHaveBeenCalled();
  });

  it('lar feilbeskjed fra angre-callbacken forbli synlig', () => {
    showToast('Funn', { raw: true, onUndo: () => showToast('Kunne ikke lagre', { raw: true }) });
    document.querySelector('#registered-toast button').click();
    vi.advanceTimersByTime(20);
    const toast = document.getElementById('registered-toast');
    expect(toast.textContent).toBe('Kunne ikke lagre');
    expect(toast.style.visibility).toBe('visible'); expect(toast.style.opacity).toBe('1');
  });

  it('deler timer med en annen modulinstans som bruker samme meldingsvindu', async () => {
    const annen = await import('../../public/js/ui.js?annen-toast-instans');
    annen.showToast('Gammel melding', { raw: true, duration: 1500 });
    vi.advanceTimersByTime(1000);
    showToast('Registrert', { raw: true, duration: 2500, onUndo: vi.fn() });
    vi.advanceTimersByTime(1000);
    expect(document.getElementById('registered-toast').style.opacity).toBe('1');
    expect(document.querySelector('#registered-toast button').disabled).toBe(false);
  });

  it('plasserer toast med Angra midt i minikartet under lokalitetsnamnet så han ikkje dekkjer header eller arbeidsområdet', () => {
    document.body.className = 'layout-tommel page-report';
    const miniMap = document.createElement('div');
    miniMap.id = 'felt-mini-map-card';
    miniMap.getBoundingClientRect = () => ({ top: 96, bottom: 392, left: 0, right: 390, width: 390, height: 296 });
    document.body.appendChild(miniMap);

    const pinned = document.createElement('div');
    pinned.id = 'loc-pinned';
    pinned.getBoundingClientRect = () => ({ top: 104, bottom: 152, left: 60, right: 330, width: 270, height: 48 });
    document.body.appendChild(pinned);

    showToast('Registrert', { raw: true, duration: 2500, onUndo: vi.fn() });
    const toast = document.getElementById('registered-toast');
    expect(toast.style.top).toBe('272px');
    expect(toast.style.transform).toContain('translate(-50%, -50%)');
    document.body.className = '';
  });

  it('fell tilbake under toppheader og nyttårs-ticker når minikartet ikkje er synleg', () => {
    document.body.className = 'layout-tommel page-report nyttaar-ticker-visible';
    showToast('Registrert', { raw: true, duration: 2500, onUndo: vi.fn() });
    const toast = document.getElementById('registered-toast');
    expect(toast.style.top).toBe('calc(104px + var(--nyttaar-ticker-h, 38px) + env(safe-area-inset-top, 0px))');
    expect(toast.style.transform).toContain('translate(-50%, 0)');
    document.body.className = '';
  });

  it('sentrerer lange toast-meldingar på undersider utan søkefelt så dei ikkje blir klipte øvst', () => {
    document.body.className = 'layout-tommel felt-side page-fellestur';
    showToast('Du må vera innlogga på Artsobservasjoner for å henta inn og senda denne loggen.', { raw: true, borderColor: '#f59e0b' });
    const toast = document.getElementById('registered-toast');
    expect(toast.style.transform).toContain('translate(-50%, -50%)');
    expect(toast.style.top).toBe('50%');
    document.body.className = '';
  });
});

describe('splash / toast varighet ved modusendring', () => {
  it('viser splash-vindu ved endring av modus dobbelt så lenge som standard toast', () => {
    expect(DEFAULT_TOAST_DURATION_MS).toBe(1500);
    expect(MODE_SPLASH_DURATION_MS).toBe(DEFAULT_TOAST_DURATION_MS * 2);
    expect(MODE_SPLASH_DURATION_MS).toBe(3000);
  });
});

describe('haversine', () => {
  it('should calculate distance between Oslo and Bergen correctly', () => {
    const osloLat = 59.9139;
    const osloLon = 10.7522;
    const bergenLat = 60.3913;
    const bergenLon = 5.3221;

    const distance = haversine(osloLat, osloLon, bergenLat, bergenLon);

    // Faktisk avstand Oslo-Bergen er ca 308 km
    expect(distance).toBeGreaterThan(300000); // > 300 km
    expect(distance).toBeLessThan(320000);    // < 320 km
  });

  it('should return 0 for identical coordinates', () => {
    const lat = 59.9139;
    const lon = 10.7522;

    const distance = haversine(lat, lon, lat, lon);

    expect(distance).toBe(0);
  });

  it('should calculate short distances accurately', () => {
    // To punkter ca 1 km fra hverandre
    const lat1 = 59.9139;
    const lon1 = 10.7522;
    const lat2 = 59.9229; // ca 1 km nord
    const lon2 = 10.7522;

    const distance = haversine(lat1, lon1, lat2, lon2);

    expect(distance).toBeGreaterThan(900);   // > 900 m
    expect(distance).toBeLessThan(1100);     // < 1100 m
  });

  it('should handle crossing the equator', () => {
    const distance = haversine(10, 0, -10, 0);

    expect(distance).toBeGreaterThan(2200000); // > 2200 km
    expect(distance).toBeLessThan(2300000);    // < 2300 km
  });

  it('should handle crossing the prime meridian', () => {
    const distance = haversine(0, 10, 0, -10);

    expect(distance).toBeGreaterThan(2200000); // > 2200 km
    expect(distance).toBeLessThan(2300000);    // < 2300 km
  });
});

// ─── setLocationStatus ──────────────────────────────────────────

describe('setLocationStatus', () => {
  function makeDom() {
    return { locDot: document.createElement('span'), locText: document.createElement('span') };
  }

  it('should add "pending" class to locDot for mode=pending', () => {
    const { locDot, locText } = makeDom();
    setLocationStatus(locDot, locText, 'pending', 'Henter lokasjon …');
    expect(locDot.classList.contains('pending')).toBe(true);
  });

  it('should remove "pending" class for mode=ok', () => {
    const { locDot, locText } = makeDom();
    locDot.classList.add('pending');
    setLocationStatus(locDot, locText, 'ok', 'Lokasjon hentet');
    expect(locDot.classList.contains('pending')).toBe(false);
  });

  it('should remove "pending" class for mode=error', () => {
    const { locDot, locText } = makeDom();
    locDot.classList.add('pending');
    setLocationStatus(locDot, locText, 'error', 'Kunne ikke hente lokasjon');
    expect(locDot.classList.contains('pending')).toBe(false);
  });

  it('should not throw when locDot is null', () => {
    const { locText } = makeDom();
    expect(() => setLocationStatus(null, locText, 'pending', 'Henter …')).not.toThrow();
  });
});

describe('showNoticeDialog', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('viser tittel, melding og OK-knapp, og krev trykk på OK når closeOnBackdrop er false', () => {
    const onClose = vi.fn();
    const modal = showNoticeDialog({
      id: 'test-notice-modal',
      icon: '📍',
      title: 'Vel lokalitet fyrst',
      message: 'Du må velja lokalitet fyrst, før du søkjer etter art.',
      okText: 'OK',
      closeOnBackdrop: false,
      onClose,
    });

    expect(document.getElementById('test-notice-modal')).toBe(modal);
    expect(modal.getAttribute('role')).toBe('dialog');
    expect(modal.getAttribute('aria-modal')).toBe('true');
    expect(modal.textContent).toContain('Vel lokalitet fyrst');
    expect(modal.textContent).toContain('Du må velja lokalitet fyrst, før du søkjer etter art.');

    // Klikk på bakgrunn skal IKKE lukka dialogen
    modal.click();
    expect(document.getElementById('test-notice-modal')).not.toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    // Trykk på OK skal lukka dialogen
    const okBtn = document.getElementById('test-notice-modal-ok-btn');
    expect(okBtn.textContent).toBe('OK');
    okBtn.click();
    expect(document.getElementById('test-notice-modal')).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('lukkast ved Escape', () => {
    showNoticeDialog({
      id: 'test-esc-modal',
      title: 'Privat lokalitet krevst',
      message: 'Pattedyr krev eigen privat lokalitet.',
    });
    expect(document.getElementById('test-esc-modal')).not.toBeNull();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(document.getElementById('test-esc-modal')).toBeNull();
  });

  it('bruker native <dialog> med showModal(), cancel og AbortSignal', () => {
    const origShowModal = HTMLDialogElement.prototype.showModal;
    const origClose = HTMLDialogElement.prototype.close;
    const showModal = vi.fn(function showModalMock() { this.open = true; });
    const close = vi.fn(function closeMock() { this.open = false; });
    HTMLDialogElement.prototype.showModal = showModal;
    HTMLDialogElement.prototype.close = close;
    try {
      const onClose = vi.fn();
      const modal = showNoticeDialog({
        id: 'test-notice-native',
        title: 'Arbeidslista må vera tom',
        message: 'Ta vare på henne fyrst.',
        onClose,
      });
      expect(modal.tagName).toBe('DIALOG');
      expect(showModal).toHaveBeenCalledTimes(1);
      modal.dispatchEvent(new Event('cancel', { cancelable: true }));
      expect(close).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(document.getElementById('test-notice-native')).toBeNull();

      const onAbortClose = vi.fn();
      const controller = new AbortController();
      showNoticeDialog({
        id: 'test-notice-abort',
        title: 'Varsel',
        message: 'Test avbryt',
        signal: controller.signal,
        onClose: onAbortClose,
      });
      controller.abort();
      expect(onAbortClose).toHaveBeenCalledTimes(1);
      expect(document.getElementById('test-notice-abort')).toBeNull();
    } finally {
      HTMLDialogElement.prototype.showModal = origShowModal;
      HTMLDialogElement.prototype.close = origClose;
    }
  });
});

describe('initAndroidExitConfirm', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  function makeFakeWindow(userAgent) {
    const listeners = new Map();
    const docListeners = new Map();
    const pushState = vi.fn();
    const back = vi.fn();
    const close = vi.fn();
    return {
      navigator: { userAgent },
      location: { href: 'https://kryss.ifix.no/' },
      history: { state: null, pushState, back },
      close,
      document,
      addEventListener: (type, fn) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener: (type, fn) => listeners.get(type)?.delete(fn),
      dispatch: (type, ev = {}) => {
        for (const fn of listeners.get(type) || []) fn(ev);
      },
      _pushState: pushState,
      _back: back,
      _close: close,
      _docListeners: docListeners,
    };
  }

  it('gjer ingenting på iOS eller skrivebord', () => {
    const iosWin = makeFakeWindow('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)');
    const cleanup = initAndroidExitConfirm({ win: iosWin });
    expect(iosWin._pushState).not.toHaveBeenCalled();
    iosWin.dispatch('popstate');
    expect(document.getElementById('kryss-exit-modal')).toBeNull();
    cleanup();
  });

  it('viser avsluttingsdialog på Android ved popstate, held brukaren inne ved Hald fram og går attende ved Avslutt', () => {
    const androidWin = makeFakeWindow('Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36');
    const cleanup = initAndroidExitConfirm({ win: androidWin });
    expect(androidWin._pushState).toHaveBeenCalledTimes(1);

    // Fyrste tilbake-trykk opnar stadfestingsdialog
    androidWin.dispatch('popstate');
    const modal = document.getElementById('kryss-exit-modal');
    expect(modal).not.toBeNull();
    expect(modal.getAttribute('role')).toBe('dialog');
    expect(modal.textContent).toMatch(/trygt lagr(a|et) på telefonen/);

    // «Hald fram» / «Fortsett» lukkar dialogen og legg inn ny vakt
    document.getElementById('kryss-exit-modal-stay-btn').click();
    expect(document.getElementById('kryss-exit-modal')).toBeNull();
    expect(androidWin._pushState).toHaveBeenCalledTimes(2);
    expect(androidWin._back).not.toHaveBeenCalled();

    // Nytt tilbake-trykk opnar dialogen igjen, og «Avslutt» går attende
    androidWin.dispatch('popstate');
    expect(document.getElementById('kryss-exit-modal')).not.toBeNull();
    document.getElementById('kryss-exit-modal-exit-btn').click();
    expect(document.getElementById('kryss-exit-modal')).toBeNull();
    expect(androidWin._back).toHaveBeenCalledTimes(1);

    cleanup();
  });

  it('ryddar opp dialog ved Escape og legg inn ny vakt', () => {
    const androidWin = makeFakeWindow('Mozilla/5.0 (Linux; Android 14; SM-S921B)');
    const cleanup = initAndroidExitConfirm({ win: androidWin });
    androidWin.dispatch('popstate');
    expect(document.getElementById('kryss-exit-modal')).not.toBeNull();

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(document.getElementById('kryss-exit-modal')).toBeNull();
    expect(androidWin._pushState).toHaveBeenCalledTimes(2);
    expect(androidWin._back).not.toHaveBeenCalled();

    cleanup();
  });

  it('lukkar ope tastatur ved popstate i staden for å opna avsluttingsdialog', () => {
    const androidWin = makeFakeWindow('Mozilla/5.0 (Linux; Android 15; Pixel 9)');
    const cleanup = initAndroidExitConfirm({ win: androidWin });
    expect(androidWin._pushState).toHaveBeenCalledTimes(1);

    let tastaturOpe = true;
    const onLukk = (e) => {
      if (tastaturOpe) {
        tastaturOpe = false;
        e.preventDefault();
      }
    };
    document.addEventListener('felt:lukk-tastatur', onLukk);

    try {
      // Fyrste tilbake-trykk lukkar tastaturet og legg inn ny vakt
      androidWin.dispatch('popstate');
      expect(tastaturOpe).toBe(false);
      expect(document.getElementById('kryss-exit-modal')).toBeNull();
      expect(androidWin._pushState).toHaveBeenCalledTimes(2);

      // Andre tilbake-trykk (utan ope tastatur) opnar avsluttingsdialogen
      androidWin.dispatch('popstate');
      expect(document.getElementById('kryss-exit-modal')).not.toBeNull();
    } finally {
      document.removeEventListener('felt:lukk-tastatur', onLukk);
      cleanup();
    }
  });
});

describe('showConfirmDialog', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('legg Avbryt til venstre og stadfestingsknapp til høgre, og returnerer true/false', async () => {
    const p1 = showConfirmDialog({
      id: 'test-confirm-1',
      title: 'Forlata fellesturen?',
      message: 'Loggen ligg att.',
      cancelText: 'Avbryt',
      confirmText: 'Forlat',
      danger: true,
    });
    const modal1 = document.getElementById('test-confirm-1');
    const buttons = modal1.querySelectorAll('button');
    expect(buttons).toHaveLength(2);
    expect(buttons[0].textContent).toBe('Avbryt');
    expect(buttons[1].textContent).toBe('Forlat');

    buttons[0].click();
    await expect(p1).resolves.toBe(false);
    expect(document.getElementById('test-confirm-1')).toBeNull();

    const p2 = showConfirmDialog({
      id: 'test-confirm-2',
      title: 'Sletta?',
      message: 'Dette kan ikkje angrast.',
      confirmText: 'Slett',
    });
    document.getElementById('test-confirm-2-ok-btn').click();
    await expect(p2).resolves.toBe(true);
    expect(document.getElementById('test-confirm-2')).toBeNull();
  });

  it('returnerer false ved Escape og klikk på bakgrunn', async () => {
    const pEsc = showConfirmDialog({
      id: 'test-confirm-esc',
      title: 'Stadfest',
      message: 'Test Escape',
    });
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await expect(pEsc).resolves.toBe(false);

    const pBg = showConfirmDialog({
      id: 'test-confirm-bg',
      title: 'Stadfest',
      message: 'Test bakgrunn',
    });
    document.getElementById('test-confirm-bg').click();
    await expect(pBg).resolves.toBe(false);
  });

  it('bruker native <dialog> med showModal(), cancel og AbortSignal', async () => {
    const origShowModal = HTMLDialogElement.prototype.showModal;
    const origClose = HTMLDialogElement.prototype.close;
    const showModal = vi.fn(function showModalMock() { this.open = true; });
    const close = vi.fn(function closeMock() { this.open = false; });
    HTMLDialogElement.prototype.showModal = showModal;
    HTMLDialogElement.prototype.close = close;
    try {
      const pCancel = showConfirmDialog({
        id: 'test-confirm-native',
        title: 'Sletta serverkopien?',
        message: 'Lokale lister vert behaldne.',
        danger: true,
      });
      const modal = document.getElementById('test-confirm-native');
      expect(modal.tagName).toBe('DIALOG');
      expect(showModal).toHaveBeenCalledTimes(1);
      modal.dispatchEvent(new Event('cancel', { cancelable: true }));
      await expect(pCancel).resolves.toBe(false);
      expect(close).toHaveBeenCalledTimes(1);
      expect(document.getElementById('test-confirm-native')).toBeNull();

      const controller = new AbortController();
      const pAbort = showConfirmDialog({
        id: 'test-confirm-abort',
        title: 'Sletta?',
        message: 'Test avbryt',
        signal: controller.signal,
      });
      controller.abort();
      await expect(pAbort).resolves.toBe(false);
      expect(document.getElementById('test-confirm-abort')).toBeNull();
    } finally {
      HTMLDialogElement.prototype.showModal = origShowModal;
      HTMLDialogElement.prototype.close = origClose;
    }
  });
});

describe('showChoiceDialog', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('returnerer vald verdi eller null ved Escape', async () => {
    const pChoice = showChoiceDialog({
      id: 'test-choice-1',
      title: 'Forlata fellesturen?',
      message: 'Vel kva du vil gjera.',
      choices: [
        { value: 'copy', label: 'Kopier og forlat', variant: 'primary' },
        { value: 'leave', label: 'Forlat utan kopi', variant: 'danger' },
        { value: 'cancel', label: 'Avbryt', variant: 'secondary' },
      ],
    });
    const btns = document.getElementById('test-choice-1').querySelectorAll('button');
    expect(btns).toHaveLength(3);
    btns[1].click();
    await expect(pChoice).resolves.toBe('leave');

    const pEsc = showChoiceDialog({
      id: 'test-choice-esc',
      title: 'Forlata?',
      message: 'Test',
      choices: [{ value: 'leave', label: 'Forlat' }],
    });
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await expect(pEsc).resolves.toBeNull();
  });
});
