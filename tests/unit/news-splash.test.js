import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  CURRENT_NEWS_SPLASH,
  STORAGE_KEY,
  hasReadNews,
  initNewsSplash,
  markNewsRead,
} from '../../public/js/news-splash.js';

const store = {};
const originalNewsSplash = {
  enabled: CURRENT_NEWS_SPLASH.enabled,
  id: CURRENT_NEWS_SPLASH.id,
  items: CURRENT_NEWS_SPLASH.items,
};

const TEST_SPLASH = {
  enabled: true,
  id: 'test-kryss-nyheit-v1',
  items: [
    { title: 'Nyheit 1', body: 'Skildring av fyrste nyheit.' },
    { title: 'Nyheit 2', body: 'Skildring av andre nyheit.' },
  ],
};

beforeEach(() => {
  document.body.innerHTML = '';
  document.cookie = 'kryssNewsRead=; Max-Age=0; Path=/';
  document.cookie = 'enkelAoNewsRead=; Max-Age=0; Path=/';
  CURRENT_NEWS_SPLASH.enabled = TEST_SPLASH.enabled;
  CURRENT_NEWS_SPLASH.id = TEST_SPLASH.id;
  CURRENT_NEWS_SPLASH.items = TEST_SPLASH.items;
  Object.keys(store).forEach((key) => delete store[key]);
  vi.stubGlobal('localStorage', {
    getItem: vi.fn((key) => store[key] ?? null),
    setItem: vi.fn((key, value) => { store[key] = String(value); }),
    clear: vi.fn(() => {
      Object.keys(store).forEach((key) => delete store[key]);
    }),
  });
});

describe('news-splash', () => {
  it('er deaktivert som standard når inga nyheit er aktiv', () => {
    CURRENT_NEWS_SPLASH.enabled = originalNewsSplash.enabled;
    CURRENT_NEWS_SPLASH.id = originalNewsSplash.id;
    CURRENT_NEWS_SPLASH.items = originalNewsSplash.items;

    initNewsSplash();

    expect(CURRENT_NEWS_SPLASH.enabled).toBe(false);
    expect(document.querySelector('.news-splash')).toBeFalsy();
  });

  it('viser nyheter når ingenting er lest, også uten observasjoner', () => {
    initNewsSplash();

    expect(document.querySelector('.news-splash')).toBeTruthy();
    expect(document.body.textContent).toContain('Nytt i Kryss');
    expect(document.body.textContent).toContain('Se endringslogg');

    CURRENT_NEWS_SPLASH.items.forEach((item) => {
      expect(document.body.textContent).toContain(item.title);
      expect(document.body.textContent).toContain(item.body);
    });
  });

  it('rendrer valgfri lenke på et punkt som har den', () => {
    CURRENT_NEWS_SPLASH.items = [
      { title: 'Med lenke', body: 'Tekst', link: { href: 'mailto:a@b.no', text: 'a@b.no' } },
      { title: 'Uten lenke', body: 'Tekst' },
    ];

    initNewsSplash();

    const lenker = document.querySelectorAll('.news-splash-item-link');
    expect(lenker).toHaveLength(1);
    expect(lenker[0].getAttribute('href')).toBe('mailto:a@b.no');
    expect(lenker[0].textContent).toBe('a@b.no');
  });

  it('hopper over ufullstendig lenke uten å kaste', () => {
    CURRENT_NEWS_SPLASH.items = [
      { title: 'Mangler text', body: 'Tekst', link: { href: 'mailto:a@b.no' } },
      { title: 'Mangler href', body: 'Tekst', link: { text: 'a@b.no' } },
    ];

    initNewsSplash();

    expect(document.querySelector('.news-splash')).toBeTruthy();
    expect(document.querySelectorAll('.news-splash-item-link')).toHaveLength(0);
  });

  it('skjuler nyheter etter at nyeste er lest og lagrar under kryssNewsRead', () => {
    markNewsRead();
    initNewsSplash();

    expect(STORAGE_KEY).toBe('kryssNewsRead');
    expect(store.kryssNewsRead).toBe(CURRENT_NEWS_SPLASH.id);
    expect(document.cookie).toContain(`kryssNewsRead=${encodeURIComponent(CURRENT_NEWS_SPLASH.id)}`);
    expect(hasReadNews()).toBe(true);
    expect(document.querySelector('.news-splash')).toBeFalsy();
  });

  it('les fallback frå tidlegare enkelAoNewsRead-nøkkel i cookie og localStorage', () => {
    store.enkelAoNewsRead = CURRENT_NEWS_SPLASH.id;
    expect(hasReadNews()).toBe(true);

    delete store.enkelAoNewsRead;
    document.cookie = `enkelAoNewsRead=${encodeURIComponent(CURRENT_NEWS_SPLASH.id)}; Path=/`;
    expect(hasReadNews()).toBe(true);
  });

  it('viser ikke splash når nyheten er manuelt skrudd av', () => {
    CURRENT_NEWS_SPLASH.enabled = false;

    initNewsSplash();

    expect(document.querySelector('.news-splash')).toBeFalsy();
  });

  it('lagrer lest-status når brukeren trykker skjønner', () => {
    initNewsSplash();

    document.querySelector('.news-splash-button').click();

    expect(hasReadNews()).toBe(true);
    expect(document.querySelector('.news-splash')).toBeFalsy();
  });

  it('viser aktiv nyhet selv om en gammel nyhets-id er lest', () => {
    markNewsRead('visit-locks-v1');
    initNewsSplash();

    expect(document.querySelector('.news-splash')).toBeTruthy();
    expect(document.body.textContent).toContain(CURRENT_NEWS_SPLASH.items[0].title);
    expect(hasReadNews(CURRENT_NEWS_SPLASH.id)).toBe(false);
  });

  it('utsetter ResizeObserver-hintoppdatering til requestAnimationFrame', () => {
    let observerCb = null;
    const rafQueue = [];
    vi.stubGlobal('ResizeObserver', class {
      constructor(cb) { observerCb = cb; }
      observe() {}
      disconnect() {}
    });
    vi.stubGlobal('requestAnimationFrame', vi.fn((cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    }));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());

    try {
      initNewsSplash();
      const panel = document.querySelector('.news-splash-panel');
      const hint = document.querySelector('.news-splash-scroll-hint');
      expect(panel).toBeTruthy();
      expect(hint).toBeTruthy();

      Object.defineProperty(panel, 'scrollHeight', { value: 800, configurable: true });
      Object.defineProperty(panel, 'clientHeight', { value: 400, configurable: true });
      panel.scrollTop = 0;

      // Kjør innleiande rAF slik at hintet vert synleg (ikkje .skjult)
      rafQueue.shift()();
      expect(hint.classList.contains('skjult')).toBe(false);

      // No simuler at panelet veks så alt får plass utan rulling
      Object.defineProperty(panel, 'clientHeight', { value: 800, configurable: true });
      observerCb();

      // Hint-klassa skal ikkje endrast synkront i ResizeObserver-callbacken
      expect(hint.classList.contains('skjult')).toBe(false);
      expect(rafQueue.length).toBeGreaterThanOrEqual(1);

      rafQueue.pop()();
      expect(hint.classList.contains('skjult')).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
