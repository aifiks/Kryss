import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  cleanFreshQueryParam,
  isUserBusyForAutoReload,
  showSwUpdateReadyBanner,
  checkForServiceWorkerUpdate,
  setupServiceWorkerAutoUpdate,
  resetSwAutoUpdateForTests,
  setNetworkMode,
  SW_UPDATE_CHECK_MIN_INTERVAL_MS,
  SW_AUTO_RELOAD_COOLDOWN_MS,
} from '../../public/js/offline-db.js';

describe('SW auto-oppdatering og ?_fresh=-opprydding', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    document.body.innerHTML = '';
    document.body.className = '';
    delete document.body.dataset.kryssTour;
    resetSwAutoUpdateForTests();
    setNetworkMode('hybrid');
    window.history.replaceState(null, '', '/');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('cleanFreshQueryParam fjernar _fresh men tek vare på andre parametrar og hash', () => {
    window.history.replaceState(null, '', '/?gruppe=8&_fresh=nyttaar&nx_date=2026-12-31#nyttaar');
    expect(cleanFreshQueryParam()).toBe(true);
    expect(window.location.search).toBe('?gruppe=8&nx_date=2026-12-31');
    expect(window.location.hash).toBe('#nyttaar');
    expect(cleanFreshQueryParam()).toBe(false);
  });

  it('isUserBusyForAutoReload returnerer false i ro og true når brukaren skriv, har opne modal eller omvising', () => {
    expect(isUserBusyForAutoReload()).toBe(false);

    document.body.classList.add('felt-kb-open');
    expect(isUserBusyForAutoReload()).toBe(true);
    document.body.classList.remove('felt-kb-open');

    document.body.dataset.kryssTour = '1';
    expect(isUserBusyForAutoReload()).toBe(true);
    delete document.body.dataset.kryssTour;

    const input = document.createElement('input');
    input.id = 'species-input';
    document.body.appendChild(input);
    input.focus();
    expect(isUserBusyForAutoReload()).toBe(true);

    input.blur();
    input.value = 'Rødstrupe';
    expect(isUserBusyForAutoReload()).toBe(true);

    input.value = '';
    const modal = document.createElement('div');
    modal.id = 'edit-modal';
    modal.style.display = 'flex';
    document.body.appendChild(modal);
    expect(isUserBusyForAutoReload()).toBe(true);

    modal.style.display = 'none';
    expect(isUserBusyForAutoReload()).toBe(false);
  });

  it('setupServiceWorkerAutoUpdate reloadar automatisk éin gong ved controllerchange i produksjon når brukaren ikkje er oppteken', () => {
    const swListeners = {};
    const reloadFn = vi.fn();
    vi.stubGlobal('navigator', {
      ...navigator,
      onLine: true,
      serviceWorker: {
        controller: { scriptURL: 'https://kryss.ifix.no/sw.js?v=0.49.0' },
        addEventListener: (type, fn) => {
          swListeners[type] = fn;
        },
        getRegistration: vi.fn(async () => null),
      },
    });

    setupServiceWorkerAutoUpdate({ hadInitialController: true, reloadFn, forceRebind: true });
    swListeners.controllerchange();
    expect(reloadFn).toHaveBeenCalledTimes(1);

    // Gjenteken controllerchange skal ikkje trigga reload-løkke
    swListeners.controllerchange();
    expect(reloadFn).toHaveBeenCalledTimes(1);
  });

  it('setupServiceWorkerAutoUpdate reloadar ikkje på fyrstegongsinstallasjon, i offline-modus eller innanfor cooldown', () => {
    const swListeners = {};
    const reloadFn = vi.fn();
    vi.stubGlobal('navigator', {
      ...navigator,
      onLine: true,
      serviceWorker: {
        controller: { scriptURL: 'https://kryss.ifix.no/sw.js?v=0.50.0' },
        addEventListener: (type, fn) => {
          swListeners[type] = fn;
        },
        getRegistration: vi.fn(async () => null),
      },
    });

    // Fyrstegongsinstallasjon (ingen controller frå før)
    setupServiceWorkerAutoUpdate({ hadInitialController: false, reloadFn, forceRebind: true });
    swListeners.controllerchange();
    expect(reloadFn).not.toHaveBeenCalled();

    // Offline-modus
    resetSwAutoUpdateForTests();
    setNetworkMode('offline');
    setupServiceWorkerAutoUpdate({ hadInitialController: true, reloadFn, forceRebind: true });
    swListeners.controllerchange();
    expect(reloadFn).not.toHaveBeenCalled();

    // Cooldown etter nyleg reload
    resetSwAutoUpdateForTests();
    setNetworkMode('hybrid');
    sessionStorage.setItem('kryss_sw_last_reload_ts', String(Date.now()));
    setupServiceWorkerAutoUpdate({ hadInitialController: true, reloadFn, forceRebind: true });
    swListeners.controllerchange();
    expect(reloadFn).not.toHaveBeenCalled();
    expect(SW_AUTO_RELOAD_COOLDOWN_MS).toBeGreaterThan(0);
  });

  it('setupServiceWorkerAutoUpdate viser banner i staden for å reloada når brukaren er midt i utfylling', () => {
    const swListeners = {};
    const reloadFn = vi.fn();
    const input = document.createElement('input');
    input.id = 'species-input';
    input.value = 'Gråtrost';
    document.body.appendChild(input);

    vi.stubGlobal('navigator', {
      ...navigator,
      onLine: true,
      serviceWorker: {
        controller: { scriptURL: 'https://kryss.ifix.no/sw.js?v=0.50.0' },
        addEventListener: (type, fn) => {
          swListeners[type] = fn;
        },
        getRegistration: vi.fn(async () => null),
      },
    });

    setupServiceWorkerAutoUpdate({ hadInitialController: true, reloadFn, forceRebind: true });
    swListeners.controllerchange();

    expect(reloadFn).not.toHaveBeenCalled();
    const banner = document.getElementById('kryss-sw-update-banner');
    expect(banner).not.toBeNull();
    banner.querySelector('.kryss-sw-update-banner__reload').click();
    expect(reloadFn).toHaveBeenCalledTimes(1);
  });

  it('showSwUpdateReadyBanner kan lukkast med lukkeknappen og dupliserer ikkje seg sjølv', () => {
    const first = showSwUpdateReadyBanner();
    const second = showSwUpdateReadyBanner();
    expect(second).toBe(first);
    first.querySelector('.kryss-sw-update-banner__close').click();
    expect(document.getElementById('kryss-sw-update-banner')).toBeNull();
  });

  it('checkForServiceWorkerUpdate kallar reg.update(), strupar hyppige kall og hoppar over i offline-modus', async () => {
    const updateMock = vi.fn(async () => {});
    vi.stubGlobal('navigator', {
      ...navigator,
      onLine: true,
      serviceWorker: {
        getRegistration: vi.fn(async () => ({ update: updateMock })),
      },
    });

    const t0 = 1_000_000;
    expect(await checkForServiceWorkerUpdate({ now: t0 })).toBe(true);
    expect(updateMock).toHaveBeenCalledTimes(1);

    // For tidleg for nytt kall
    expect(await checkForServiceWorkerUpdate({ now: t0 + 1000 })).toBe(false);
    expect(updateMock).toHaveBeenCalledTimes(1);

    // Etter intervallet går det nytt kall
    expect(await checkForServiceWorkerUpdate({ now: t0 + SW_UPDATE_CHECK_MIN_INTERVAL_MS + 1 })).toBe(true);
    expect(updateMock).toHaveBeenCalledTimes(2);

    // Offline-modus hoppar over sjølv med force: true
    setNetworkMode('offline');
    expect(await checkForServiceWorkerUpdate({ force: true, now: t0 + 999_999 })).toBe(false);
    expect(updateMock).toHaveBeenCalledTimes(2);
  });
});
