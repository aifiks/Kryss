import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import nb from '../../public/js/i18n/nb.js';
import nn from '../../public/js/i18n/nn.js';
import {
  ONBOARDING_STORAGE_KEY,
  TOUR_START_EVENT,
  TOUR_STEPS,
  closeTour,
  hasCompletedOnboarding,
  initOnboardingTour,
  isTourActive,
  resetOnboarding,
  startTour,
} from '../../public/js/onboarding-tour.js';

/** jsdom har ingen layout, så elementa får faste mål. */
function rect(left, top, width, height) {
  return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top };
}

function mountPage() {
  document.body.innerHTML = `
    <header class="app-header">
      <button id="mode-pill">Felt</button>
      <button id="offline-mode-toggle">Hybrid</button>
      <div class="header-actions"><a id="ao-status-dot">Logg inn</a></div>
    </header>
    <div id="felt-location-map-card">
      <div id="felt-site-empty-card">Ingen lokalitet vald</div>
      <div class="felt-mini-map-controls"></div>
    </div>
    <div id="art-antall-row"></div>
    <div id="felt-cockpit-grid">
      <div class="felt-cockpit-top"></div>
      <div id="felt-attr-row"></div>
      <div id="felt-activity-block"></div>
    </div>
    <nav id="felt-bottom-nav"></nav>
    <div id="felt-sheet-backdrop" hidden></div>`;

  const layout = {
    '#mode-pill': rect(96, 9, 58, 29),
    '#offline-mode-toggle': rect(155, 9, 59, 29),
    '.header-actions': rect(222, 9, 160, 30),
    '#felt-site-empty-card': rect(122, 56, 145, 30),
    '.felt-mini-map-controls': rect(323, 338, 60, 116),
    '#felt-location-map-card': rect(0, 48, 390, 412),
    '#art-antall-row': rect(10, 468, 370, 46),
    '#felt-cockpit-grid': rect(10, 520, 370, 258),
    '.felt-cockpit-top': rect(10, 520, 370, 95),
    '#felt-attr-row': rect(10, 621, 370, 44),
    '#felt-activity-block': rect(10, 671, 370, 107),
    '#felt-bottom-nav': rect(0, 786, 390, 58),
  };
  Object.entries(layout).forEach(([sel, r]) => {
    const el = document.querySelector(sel);
    el.getBoundingClientRect = () => r;
  });
}

const counter = () => document.querySelector('.kt-counter').textContent;
const click = (kt) => document.querySelector(`[data-kt="${kt}"]`).click();

beforeEach(() => {
  window.localStorage.clear();
  window.localStorage.setItem('app_language_v1', 'nn');
  mountPage();
  Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true });
  Object.defineProperty(window, 'innerHeight', { value: 844, configurable: true });
});

afterEach(() => {
  closeTour();
  vi.useRealTimers();
});

describe('omvisingas steg', () => {
  it('har nøyaktig 7 unike steg i riktig rekkjefølgje', () => {
    expect(TOUR_STEPS.map((s) => s.id)).toEqual([
      'modus',
      'lokalitet',
      'art',
      'antal',
      'alder',
      'aktivitet',
      'bunn',
    ]);
  });

  it('alle tekstar finst i både nynorsk og bokmål', () => {
    const keys = ['tour.dialog_label', 'tour.step_aria', 'tour.prev', 'tour.next', 'tour.skip', 'tour.done', 'tour.menu_item'];
    TOUR_STEPS.forEach((s) => keys.push(`tour.step.${s.id}.title`, `tour.step.${s.id}.body`));
    keys.forEach((k) => {
      expect(nn[k], `nn mangler ${k}`).toBeTruthy();
      expect(nb[k], `nb mangler ${k}`).toBeTruthy();
    });
  });

  it('nynorsk bruker Førre, Neste og Hopp over', () => {
    expect([nn['tour.prev'], nn['tour.next'], nn['tour.skip']]).toEqual(['Førre', 'Neste', 'Hopp over']);
  });

  it('bruker «Lokalitetsboksen» (ikkje pille) og «Fullskjermkart-knappen» (ikkje storekart) i steg 2 på både nynorsk og bokmål', () => {
    expect(nn['tour.step.lokalitet.body']).toContain('Lokalitetsboksen');
    expect(nn['tour.step.lokalitet.body']).not.toMatch(/pill[ae]/i);
    expect(nn['tour.step.lokalitet.body']).toContain('Fullskjermkart-knappen');
    expect(nn['tour.step.lokalitet.body']).not.toMatch(/storkart|storekart/i);
    expect(nb['tour.step.lokalitet.body']).toContain('Lokalitetsboksen');
    expect(nb['tour.step.lokalitet.body']).not.toMatch(/pill[ae]/i);
    expect(nb['tour.step.lokalitet.body']).toContain('Fullskjermkart-knappen');
    expect(nb['tour.step.lokalitet.body']).not.toMatch(/storkart|storekart/i);
  });

  it('forklarer at alder/kjønn tilpassar seg artsgruppa og at hurtigknappane kan få forkortingar', () => {
    expect(nn['tour.step.alder.body']).toMatch(/artsgruppa/i);
    expect(nb['tour.step.alder.body']).toMatch(/artsgruppen/i);
    expect(nn['tour.step.aktivitet.body']).toMatch(/forkortingar/i);
    expect(nb['tour.step.aktivitet.body']).toMatch(/forkortelser/i);
  });
});

describe('startTour og navigasjon', () => {
  it('opnar som dialog med stegteljar 1/7 og utan Førre på første steg', () => {
    expect(startTour()).toBe(true);
    const root = document.getElementById('kryss-tour');
    expect(root.getAttribute('role')).toBe('dialog');
    expect(root.getAttribute('aria-modal')).toBe('true');
    expect(counter()).toBe('1/7');
    expect(document.querySelector('.kt-title').textContent).toBe('Modus og toppmeny');
    expect(document.querySelector('[data-kt="prev"]').disabled).toBe(true);
    expect(document.querySelector('[data-kt="next"]').textContent).toBe('Neste');
  });

  it('startar ikkje to gongar', () => {
    expect(startTour()).toBe(true);
    expect(startTour()).toBe(false);
    expect(document.querySelectorAll('#kryss-tour')).toHaveLength(1);
  });

  it('Neste og Førre flyttar mellom stega', () => {
    startTour();
    click('next');
    click('next');
    expect(counter()).toBe('3/7');
    click('prev');
    expect(counter()).toBe('2/7');
  });

  it('siste steg har Ferdig, ingen Hopp over, og lukkar omvisinga', () => {
    startTour();
    for (let i = 0; i < 6; i += 1) click('next');
    expect(counter()).toBe('7/7');
    expect(document.querySelector('[data-kt="next"]').textContent).toBe('Ferdig');
    expect(document.querySelector('[data-kt="skip"]').hidden).toBe(true);
    click('next');
    expect(isTourActive()).toBe(false);
    expect(document.getElementById('kryss-tour')).toBeNull();
  });

  it('Hopp over og Escape lukkar og markerer omvisinga som sett', () => {
    startTour();
    click('skip');
    expect(isTourActive()).toBe(false);
    expect(window.localStorage.getItem(ONBOARDING_STORAGE_KEY)).toBe('1');

    resetOnboarding();
    startTour();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(isTourActive()).toBe(false);
    expect(hasCompletedOnboarding()).toBe(true);
  });

  it('piltastar flyttar mellom steg', () => {
    startTour();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(counter()).toBe('2/7');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(counter()).toBe('1/7');
  });
});

describe('spotlight og plassering', () => {
  it('lagar éi utskjering per synleg gruppe, og slår saman dei som ligg inntil kvarandre', () => {
    startTour();
    // Steg 1: modus-pillane og header-actions ligg tett → éi samanslått utskjering.
    expect(document.querySelectorAll('.kt-ring')).toHaveLength(1);
    click('next');
    // Steg 2: lokalitetsboksen og kartknappane ligg langt frå kvarandre → to.
    expect(document.querySelectorAll('.kt-ring')).toHaveLength(2);
    expect(document.querySelectorAll('#kt-cut rect').length).toBeGreaterThanOrEqual(3);
  });

  it('plasserer tekstboksen i steg 2 over kartet med piler mot lokalitetsboksen og kartknappane til høgre', () => {
    startTour({ startAt: 1 });
    const card = document.querySelector('.kt-card');
    expect(card.dataset.place).toBe('map-overlay');
    expect(card.dataset.arrows).toBe('svg');

    const cardLeft = parseFloat(card.style.left);
    const cardTop = parseFloat(card.style.top);
    const cardWidth = parseFloat(card.style.width);
    // Under lokalitetsboksen (bottom = 86 + 6 = 92) og til venstre for kartknappane (left = 323 - 6 = 317)
    expect(cardTop).toBeGreaterThanOrEqual(92);
    expect(cardTop).toBeLessThan(460);
    expect(cardLeft + cardWidth).toBeLessThan(317);

    const arrows = Array.from(document.querySelectorAll('.kt-arrow'));
    expect(arrows).toHaveLength(2);
    expect(arrows.map((a) => a.getAttribute('data-dir'))).toEqual(['up', 'right']);
    expect(document.querySelectorAll('.kt-arrow-line')).toHaveLength(2);

    // Neste steg (art) skal ikkje ha SVG-piler eller låst breidd.
    click('next');
    expect(card.dataset.arrows).toBeUndefined();
    expect(card.style.width).toBe('');
    expect(document.querySelectorAll('.kt-arrow-line')).toHaveLength(0);
  });

  it('speglar steg 2 i venstrehandsmodus når kartknappane ligg til venstre', () => {
    document.querySelector('.felt-mini-map-controls').getBoundingClientRect = () => rect(8, 338, 60, 116);
    startTour({ startAt: 1 });
    const card = document.querySelector('.kt-card');
    expect(card.dataset.place).toBe('map-overlay');
    expect(parseFloat(card.style.left)).toBeGreaterThan(74);

    const dirs = Array.from(document.querySelectorAll('.kt-arrow')).map((a) => a.getAttribute('data-dir'));
    expect(dirs).toEqual(['up', 'left']);
  });

  it('set boksen over målet når det er nedst, og under når det er øvst', () => {
    startTour();
    expect(document.querySelector('.kt-card').dataset.place).toBe('below');
    for (let i = 0; i < 6; i += 1) click('next');
    expect(document.querySelector('.kt-card').dataset.place).toBe('above');
  });

  it('viser sentrert boks utan spotlight når elementa manglar', () => {
    document.body.innerHTML = '<div id="felt-sheet-backdrop" hidden></div>';
    startTour();
    expect(document.querySelectorAll('.kt-ring')).toHaveLength(0);
    expect(document.querySelector('.kt-card').dataset.place).toBe('center');
    expect(counter()).toBe('1/7');
  });

  it('bruker fallback-element når hovudgruppa er skjult', () => {
    document.querySelector('.felt-cockpit-top').getBoundingClientRect = () => rect(0, 0, 0, 0);
    startTour({ startAt: 3 });
    expect(counter()).toBe('4/7');
    expect(document.querySelectorAll('.kt-ring')).toHaveLength(1); // #felt-cockpit-grid
  });
});

describe('første besøk og Meny-oppstart', () => {
  it('lagrar nøkkelen når omvisinga er lukka, og hasCompletedOnboarding speglar han', () => {
    expect(hasCompletedOnboarding()).toBe(false);
    startTour();
    closeTour();
    expect(window.localStorage.getItem(ONBOARDING_STORAGE_KEY)).toBe('1');
    expect(hasCompletedOnboarding()).toBe(true);
  });

  it('opnar ikkje automatisk i jsdom, men «kryss:start-tour» startar ho (ogso etter at ho er sett)', () => {
    vi.useFakeTimers();
    window.localStorage.setItem(ONBOARDING_STORAGE_KEY, '1');
    initOnboardingTour();
    vi.advanceTimersByTime(2000);
    expect(isTourActive()).toBe(false);

    document.dispatchEvent(new CustomEvent(TOUR_START_EVENT));
    vi.advanceTimersByTime(1000);
    expect(isTourActive()).toBe(true);
    expect(counter()).toBe('1/7');
  });

  it('ventar med å starte medan Meny-arket framleis er open', () => {
    vi.useFakeTimers();
    initOnboardingTour({ autoStart: false });
    document.getElementById('felt-sheet-backdrop').hidden = false;
    document.dispatchEvent(new CustomEvent(TOUR_START_EVENT));
    vi.advanceTimersByTime(1500);
    expect(isTourActive()).toBe(false);
    document.getElementById('felt-sheet-backdrop').hidden = true;
    vi.advanceTimersByTime(1000);
    expect(isTourActive()).toBe(true);
  });
});
