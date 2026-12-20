import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { showToast, showNoticeDialog, haversine, setLocationStatus, DEFAULT_TOAST_DURATION_MS, MODE_SPLASH_DURATION_MS } from '../../public/js/ui.js';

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

  it('plasserer toast med Angre rett over søkefeltet i tommelmodus', () => {
    document.body.className = 'layout-tommel page-report';
    const row = document.createElement('div');
    row.id = 'art-antall-row';
    row.getBoundingClientRect = () => ({ top: 420, bottom: 472, left: 0, right: 390, width: 390, height: 52 });
    document.body.appendChild(row);

    showToast('Registrert', { raw: true, duration: 2500, onUndo: vi.fn() });
    const toast = document.getElementById('registered-toast');
    expect(toast.style.top).toBe('412px');
    expect(toast.style.transform).toContain('translate(-50%, -100%)');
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
});

