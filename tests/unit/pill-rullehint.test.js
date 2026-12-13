import { describe, it, expect, vi, afterEach } from 'vitest';
import { kantstatus, oppdaterRullehint, initRullehint } from '../../public/js/pill-rullehint.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('kantstatus', () => {
  it('viser ingenting når raden ikke flyter over', () => {
    expect(kantstatus(0, 300, 300)).toEqual({ venstre: false, hoyre: false });
    expect(kantstatus(0, 200, 300)).toEqual({ venstre: false, hoyre: false });
  });

  it('subpiksel-overflyt regnes ikke som overflyt', () => {
    expect(kantstatus(0, 301.5, 300)).toEqual({ venstre: false, hoyre: false });
  });

  it('mer til høyre i starten', () => {
    expect(kantstatus(0, 600, 300)).toEqual({ venstre: false, hoyre: true });
  });

  it('mer på begge sider midt i', () => {
    expect(kantstatus(150, 600, 300)).toEqual({ venstre: true, hoyre: true });
  });

  it('bare venstre når raden er dratt til enden, også med avrunding', () => {
    expect(kantstatus(300, 600, 300)).toEqual({ venstre: true, hoyre: false });
    expect(kantstatus(299, 600, 300)).toEqual({ venstre: true, hoyre: false });
  });
});

function rad({ scrollLeft = 0, scrollWidth, clientWidth }) {
  const el = document.createElement('div');
  Object.defineProperty(el, 'scrollWidth', { value: scrollWidth, configurable: true });
  Object.defineProperty(el, 'clientWidth', { value: clientWidth, configurable: true });
  el.scrollLeft = scrollLeft;
  return el;
}

describe('oppdaterRullehint', () => {
  it('setter og fjerner attributtene CSS-uttoningen leser', () => {
    const el = rad({ scrollWidth: 600, clientWidth: 300 });
    oppdaterRullehint(el);
    expect(el.hasAttribute('data-mer-hoyre')).toBe(true);
    expect(el.hasAttribute('data-mer-venstre')).toBe(false);

    Object.defineProperty(el, 'scrollWidth', { value: 300 });
    oppdaterRullehint(el);
    expect(el.hasAttribute('data-mer-hoyre')).toBe(false);
  });

  it('initRullehint oppdaterer ved rulling og kobles bare på én gang', () => {
    const el = rad({ scrollWidth: 600, clientWidth: 300 });
    initRullehint(el);
    initRullehint(el);
    expect(el.dataset.rullehintInit).toBe('true');
    el.scrollLeft = 150;
    el.dispatchEvent(new Event('scroll'));
    expect(el.hasAttribute('data-mer-venstre')).toBe(true);
    expect(el.hasAttribute('data-mer-hoyre')).toBe(true);
  });

  it('initRullehint utsetter ResizeObserver-oppdatering til requestAnimationFrame for å unngå ResizeObserver-loop', () => {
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

    const el = rad({ scrollWidth: 300, clientWidth: 300 });
    initRullehint(el);
    expect(el.hasAttribute('data-mer-hoyre')).toBe(false);

    Object.defineProperty(el, 'scrollWidth', { value: 600, configurable: true });
    observerCb();

    // Skal ikkje mutera DOM synkront inne i ResizeObserver-callbacken
    expect(el.hasAttribute('data-mer-hoyre')).toBe(false);
    expect(rafQueue).toHaveLength(1);

    rafQueue[0]();
    expect(el.hasAttribute('data-mer-hoyre')).toBe(true);
  });
});
