import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeEach, vi } from 'vitest';

const makeGroups = (count) =>
  Array.from({ length: count }, (_, i) => ({
    id: String(i + 1),
    nameNb: `Gruppe ${i + 1}`,
    nameNn: `Gruppe ${i + 1}`,
    icon: '🌿',
    enabled: true,
  }));

let currentMockGroups = makeGroups(22);

vi.mock('../../public/js/api.js', () => ({
  loadSpeciesGroupsIndex: vi.fn(async () => ({
    defaultGroupId: '8',
    groups: currentMockGroups,
  })),
}));

vi.mock('../../public/js/gruppe-skjema.js', () => ({
  artsgruppeVisningsnavn: (g) => g.nameNn || g.nameNb,
}));

vi.mock('../../public/js/storage.js', () => ({
  isNynorsk: () => true,
}));

vi.mock('../../public/js/i18n.js', () => ({
  t: (key, vars) => `${key}:${vars?.name || vars?.group || ''}`,
}));

const localStore = {};
vi.stubGlobal('localStorage', {
  getItem: vi.fn((key) => (key in localStore ? localStore[key] : null)),
  setItem: vi.fn((key, value) => {
    localStore[key] = String(value);
  }),
  removeItem: vi.fn((key) => {
    delete localStore[key];
  }),
  clear: vi.fn(() => {
    for (const k of Object.keys(localStore)) delete localStore[k];
  }),
});

import { initArtsgruppeVelger, ACTIVE_SPECIES_GROUP_KEY } from '../../public/js/species-group-nav.js';
import {
  VISIBLE_SPECIES_GROUPS_KEY,
  MULTI_SELECT_SPECIES_GROUPS_KEY,
  CHECKED_SPECIES_GROUPS_KEY,
  ORDER_SPECIES_GROUPS_KEY,
} from '../../public/js/species-group-prefs.js';
import { utlosFlytteVibrasjon, FLYTT_VIBRASJON_MS } from '../../public/js/haptics.js';

describe('species-group-nav – artsgruppemeny utan unødig rulling', () => {
  let triggerBtn;
  let iconEl;

  beforeEach(() => {
    localStorage.clear();
    currentMockGroups = makeGroups(22);
    document.body.innerHTML = `
      <button type="button" id="species-group-trigger">
        <span id="species-group-icon">🦉</span>
      </button>
    `;
    triggerBtn = document.getElementById('species-group-trigger');
    iconEl = document.getElementById('species-group-icon');
    Object.defineProperty(window, 'innerHeight', { value: 667, configurable: true });
    Object.defineProperty(window, 'innerWidth', { value: 375, configurable: true });
  });

  it('viser alle 10 artsgrupper utan 420px-avgrensing i éi kolonne når høgda strekk til', async () => {
    currentMockGroups = makeGroups(10);
    triggerBtn.getBoundingClientRect = () => ({
      top: 12,
      bottom: 56,
      left: 316,
      right: 360,
      width: 44,
      height: 44,
    });

    await initArtsgruppeVelger({ currentGroupId: '8', triggerBtn, iconEl });
    triggerBtn.click();

    const menu = document.querySelector('.species-group-menu');
    expect(menu).not.toBeNull();
    expect(menu.style.display).toBe('block');
    expect(menu.dataset.columns).toBe('1');
    expect(parseInt(menu.style.maxHeight, 10)).toBe(599);
    expect(menu.querySelectorAll('[role="menuitem"]').length).toBe(10);
  });

  it('byt til to kolonnar når éi kolonne ikkje får plass i høgda, med minst 44px treffflate og rulling som reserve', async () => {
    triggerBtn.getBoundingClientRect = () => ({
      top: 12,
      bottom: 56,
      left: 316,
      right: 360,
      width: 44,
      height: 44,
    });

    await initArtsgruppeVelger({ currentGroupId: '8', triggerBtn, iconEl });
    triggerBtn.click();

    const menu = document.querySelector('.species-group-menu');
    expect(menu).not.toBeNull();
    expect(menu.style.display).toBe('block');
    expect(menu.dataset.columns).toBe('2');
    expect(menu.style.overflowY).toBe('auto');
    expect(menu.style.overscrollBehavior).toBe('contain');
    expect(menu.style.top).toBe('62px');
    expect(menu.style.bottom).toBe('auto');
    expect(parseInt(menu.style.maxHeight, 10)).toBe(599);

    const items = menu.querySelectorAll('[role="menuitem"]');
    expect(items.length).toBe(22);
    for (const item of items) {
      expect(item.style.minHeight).toBe('44px');
    }

    const active = menu.querySelector('[aria-current="page"]');
    expect(active).not.toBeNull();
    expect(active.textContent).toContain('Gruppe 8');
  });

  it('opnar oppover når det er lite plass under knappen (t.d. botnmeny)', async () => {
    triggerBtn.getBoundingClientRect = () => ({
      top: 610,
      bottom: 654,
      left: 316,
      right: 360,
      width: 44,
      height: 44,
    });

    await initArtsgruppeVelger({ currentGroupId: '8', triggerBtn, iconEl });
    triggerBtn.click();

    const menu = document.querySelector('.species-group-menu');
    expect(menu.style.top).toBe('auto');
    expect(parseInt(menu.style.bottom, 10)).toBeGreaterThan(0);
    expect(parseInt(menu.style.maxHeight, 10)).toBe(598);
  });

  it('lukkar menyen med Escape og klikk utanfor', async () => {
    triggerBtn.getBoundingClientRect = () => ({
      top: 12,
      bottom: 56,
      left: 316,
      right: 360,
      width: 44,
      height: 44,
    });

    await initArtsgruppeVelger({ currentGroupId: '8', triggerBtn, iconEl });
    triggerBtn.click();

    const menu = document.querySelector('.species-group-menu');
    expect(menu.style.display).toBe('block');

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(menu.style.display).toBe('none');
    expect(triggerBtn.getAttribute('aria-expanded')).toBe('false');

    triggerBtn.click();
    expect(menu.style.display).toBe('block');
    document.body.click();
    expect(menu.style.display).toBe('none');
  });

  it('viser «Tilpass...» nedst i menyen og opnar «Tilpass artsgrupper»-visinga med tilbake-knapp og synlegheitsbrytarar', async () => {
    currentMockGroups = [
      { id: '8', nameNb: 'Fugler', nameNn: 'Fuglar', icon: '🦉', enabled: true },
      { id: '9', nameNb: 'Amfibier og reptiler', nameNn: 'Amfibium og reptil', icon: '🐸', enabled: true },
      { id: '1', nameNb: 'Karplanter', nameNn: 'Karplantar', icon: '🌿', enabled: true },
    ];
    triggerBtn.getBoundingClientRect = () => ({
      top: 12, bottom: 56, left: 316, right: 360, width: 44, height: 44,
    });

    await initArtsgruppeVelger({ currentGroupId: '8', triggerBtn, iconEl });
    triggerBtn.click();

    const customizeBtn = document.querySelector('.species-group-menu-customize');
    expect(customizeBtn).not.toBeNull();
    customizeBtn.click();

    const dialog = document.querySelector('.sg-customize-view');
    expect(dialog).not.toBeNull();
    expect(dialog.querySelector('#sg-multi-select-toggle')).not.toBeNull();
    expect(dialog.querySelectorAll('[data-action="back"]').length).toBeGreaterThanOrEqual(1);

    // Skjul Amfibium og reptil ('9') og Karplantar ('1')
    const toggle9 = dialog.querySelector('input[data-visible-group-id="9"]');
    const toggle1 = dialog.querySelector('input[data-visible-group-id="1"]');
    const toggle8 = dialog.querySelector('input[data-visible-group-id="8"]');

    toggle9.checked = false;
    toggle9.dispatchEvent(new Event('change'));
    toggle1.checked = false;
    toggle1.dispatchEvent(new Event('change'));

    // Siste synlege gruppe ('8') skal vera låst (disabled) så minst éi alltid er synleg
    expect(toggle8.checked).toBe(true);
    expect(toggle8.disabled).toBe(true);
    expect(JSON.parse(localStorage.getItem(VISIBLE_SPECIES_GROUPS_KEY))).toEqual(['8']);

    // Tilbake-knapp lukkar visinga og menyen viser berre synlege artsgrupper
    dialog.querySelector('.sg-customize-back-btn').click();
    expect(document.querySelector('.sg-customize-view')).toBeNull();

    triggerBtn.click();
    const menuItems = document.querySelectorAll('.species-group-menu [role="menuitem"]');
    expect(menuItems.length).toBe(1);
    expect(menuItems[0].dataset.groupId).toBe('8');
  });

  it('støttar fleirval i menyen utan automatisk lukking, låser siste hake og viser emojiar / emoji+tal på menyknappen', async () => {
    currentMockGroups = [
      { id: '8', nameNb: 'Fugler', nameNn: 'Fuglar', icon: '🦉', enabled: true },
      { id: '9', nameNb: 'Amfibier og reptiler', nameNn: 'Amfibium og reptil', icon: '🐸', enabled: true },
      { id: '1', nameNb: 'Karplanter', nameNn: 'Karplantar', icon: '🌿', enabled: true },
      { id: '11', nameNb: 'Pattedyr', nameNn: 'Pattedyr', icon: '🦌', enabled: true },
    ];
    triggerBtn.getBoundingClientRect = () => ({
      top: 12, bottom: 56, left: 316, right: 360, width: 44, height: 44,
    });

    await initArtsgruppeVelger({ currentGroupId: '8', triggerBtn, iconEl });
    triggerBtn.click();
    document.querySelector('.species-group-menu-customize').click();

    // Slå på fleirval
    const multiSwitch = document.querySelector('#sg-multi-select-toggle');
    multiSwitch.checked = true;
    multiSwitch.dispatchEvent(new Event('change'));
    expect(localStorage.getItem(MULTI_SELECT_SPECIES_GROUPS_KEY)).toBe('1');
    document.querySelector('.sg-customize-back-btn').click();

    // Opna menyen — kvar synleg artsgruppe skal ha avkryssingsboks
    triggerBtn.click();
    const menu = document.querySelector('.species-group-menu');
    expect(menu.style.display).toBe('block');
    const checkboxes = menu.querySelectorAll('input[type="checkbox"].species-group-menu-checkbox');
    expect(checkboxes.length).toBe(4);

    const cb8 = menu.querySelector('input[data-group-id="8"]');
    const cb9 = menu.querySelector('input[data-group-id="9"]');
    const cb1 = menu.querySelector('input[data-group-id="1"]');
    const cb11 = menu.querySelector('input[data-group-id="11"]');

    // 1 vald gruppe: berre éin emoji, ingen tekst, siste hake er låst
    expect(cb8.checked).toBe(true);
    expect(cb8.disabled).toBe(true);
    expect(cb9.checked).toBe(false);
    expect(triggerBtn.textContent.trim()).toBe('🦉');

    // 2 valde grupper: berre dei to emojiane utan tekst, menyen held seg open
    cb9.checked = true;
    cb9.dispatchEvent(new Event('change', { bubbles: true }));
    expect(menu.style.display).toBe('block');
    expect(cb8.disabled).toBe(false);
    expect(triggerBtn.classList.contains('is-multi-active')).toBe(true);
    expect(triggerBtn.textContent.replace(/\s+/g, '')).toBe('🦉🐸');

    // 3 valde grupper: éin emoji +2 utan tekst
    cb1.checked = true;
    cb1.dispatchEvent(new Event('change', { bubbles: true }));
    expect(menu.style.display).toBe('block');
    expect(triggerBtn.textContent.replace(/\s+/g, '')).toBe('🦉+2');

    // 4 valde grupper: éin emoji +3 utan tekst
    cb11.checked = true;
    cb11.dispatchEvent(new Event('change', { bubbles: true }));
    expect(menu.style.display).toBe('block');
    expect(triggerBtn.textContent.replace(/\s+/g, '')).toBe('🦉+3');
    expect(JSON.parse(localStorage.getItem(CHECKED_SPECIES_GROUPS_KEY))).toEqual(['8', '9', '1', '11']);

    // Trykk utanfor menyen på eit element som stoppar bobling (t.d. Leaflet-kart) skal lukka menyen
    const mapStub = document.createElement('div');
    mapStub.addEventListener('pointerdown', (e) => e.stopPropagation());
    mapStub.addEventListener('click', (e) => e.stopPropagation());
    document.body.appendChild(mapStub);
    mapStub.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(menu.style.display).toBe('none');

    // Opna igjen og fjern haker ned til berre '9' -> berre 🐸 og låst siste hake
    triggerBtn.click();
    expect(menu.style.display).toBe('block');
    const cb8b = menu.querySelector('input[data-group-id="8"]');
    const cb9b = menu.querySelector('input[data-group-id="9"]');
    const cb1b = menu.querySelector('input[data-group-id="1"]');
    const cb11b = menu.querySelector('input[data-group-id="11"]');

    cb8b.checked = false;
    cb8b.dispatchEvent(new Event('change', { bubbles: true }));
    cb1b.checked = false;
    cb1b.dispatchEvent(new Event('change', { bubbles: true }));
    cb11b.checked = false;
    cb11b.dispatchEvent(new Event('change', { bubbles: true }));
    expect(cb9b.checked).toBe(true);
    expect(cb9b.disabled).toBe(true);
    expect(triggerBtn.classList.contains('is-multi-active')).toBe(false);
    expect(triggerBtn.querySelector('.species-group-multi-label')).toBeNull();
    expect(triggerBtn.textContent.trim()).toBe('🐸');

    // Slå av fleirval igjen -> vanleg einkeltval-meny
    document.querySelector('.species-group-menu-customize').click();
    const multiSwitchOff = document.querySelector('#sg-multi-select-toggle');
    multiSwitchOff.checked = false;
    multiSwitchOff.dispatchEvent(new Event('change'));
    document.querySelector('.sg-customize-back-btn').click();

    triggerBtn.click();
    expect(menu.querySelectorAll('[role="menuitem"]').length).toBe(4);
    expect(menu.querySelectorAll('input[type="checkbox"]').length).toBe(0);
  });

  it('fjernar haka når ei avhuka gruppe blir skjult, og hukar automatisk av første synlege gruppe dersom ingen står att', async () => {
    currentMockGroups = [
      { id: '8', nameNb: 'Fugler', nameNn: 'Fuglar', icon: '🦉', enabled: true },
      { id: '9', nameNb: 'Amfibier og reptiler', nameNn: 'Amfibium og reptil', icon: '🐸', enabled: true },
      { id: '1', nameNb: 'Karplanter', nameNn: 'Karplantar', icon: '🌿', enabled: true },
    ];
    localStorage.setItem(MULTI_SELECT_SPECIES_GROUPS_KEY, '1');
    localStorage.setItem(CHECKED_SPECIES_GROUPS_KEY, JSON.stringify(['9']));
    triggerBtn.getBoundingClientRect = () => ({
      top: 12, bottom: 56, left: 316, right: 360, width: 44, height: 44,
    });

    await initArtsgruppeVelger({ currentGroupId: '8', triggerBtn, iconEl });
    triggerBtn.click();
    document.querySelector('.species-group-menu-customize').click();

    // Skjul den einaste avhuka gruppa ('9')
    const toggle9 = document.querySelector('input[data-visible-group-id="9"]');
    toggle9.checked = false;
    toggle9.dispatchEvent(new Event('change'));

    // '9' skal mista haka, og første synlege gruppe ('8') skal automatisk bli huka av
    expect(JSON.parse(localStorage.getItem(VISIBLE_SPECIES_GROUPS_KEY))).toEqual(['8', '1']);
    expect(JSON.parse(localStorage.getItem(CHECKED_SPECIES_GROUPS_KEY))).toEqual(['8']);
  });

  it('støttar dra-og-slepp med langt trykk, vibrasjon og lagra rekkjefølgje i artsgruppemenyen', async () => {
    vi.useFakeTimers();
    try {
      const vibrateMock = vi.fn(() => true);
      Object.defineProperty(navigator, 'vibrate', { value: vibrateMock, configurable: true });

      currentMockGroups = [
        { id: '8', nameNb: 'Fugler', nameNn: 'Fuglar', icon: '🦉', enabled: true },
        { id: '9', nameNb: 'Amfibier og reptiler', nameNn: 'Amfibium og reptil', icon: '🐸', enabled: true },
        { id: '1', nameNb: 'Karplanter', nameNn: 'Karplantar', icon: '🌿', enabled: true },
      ];
      localStorage.setItem(MULTI_SELECT_SPECIES_GROUPS_KEY, '1');
      localStorage.setItem(CHECKED_SPECIES_GROUPS_KEY, JSON.stringify(['8', '9']));

      triggerBtn.getBoundingClientRect = () => ({
        top: 12, bottom: 56, left: 316, right: 360, width: 44, height: 44,
      });

      await initArtsgruppeVelger({ currentGroupId: '8', triggerBtn, iconEl });
      expect(triggerBtn.textContent.replace(/\s+/g, '')).toBe('🦉🐸');

      triggerBtn.click();
      const menu = document.querySelector('.species-group-menu');
      const items = menu.querySelectorAll('.species-group-menu-item[data-group-id]');
      expect(Array.from(items).map((el) => el.dataset.groupId)).toEqual(['8', '9', '1']);

      items[0].getBoundingClientRect = () => ({ left: 10, right: 200, top: 60, bottom: 104, width: 190, height: 44 });
      items[1].getBoundingClientRect = () => ({ left: 10, right: 200, top: 106, bottom: 150, width: 190, height: 44 });
      items[2].getBoundingClientRect = () => ({ left: 10, right: 200, top: 152, bottom: 196, width: 190, height: 44 });

      // Kort trykk skal ikkje aktivera flyttemodus eller vibrera
      const shortDown = new Event('pointerdown', { bubbles: true });
      shortDown.clientX = 50;
      shortDown.clientY = 120;
      shortDown.pointerId = 1;
      items[1].dispatchEvent(shortDown);
      vi.advanceTimersByTime(200);
      window.dispatchEvent(new Event('pointerup', { bubbles: true }));
      expect(menu.classList.contains('is-reordering')).toBe(false);
      expect(vibrateMock).not.toHaveBeenCalled();

      // Langt trykk (450 ms) på Amfibium ('9') -> vibrerer + ristande flyttemodus + flytande klon
      const longDown = new Event('pointerdown', { bubbles: true });
      longDown.clientX = 50;
      longDown.clientY = 120;
      longDown.pointerId = 2;
      items[1].dispatchEvent(longDown);
      vi.advanceTimersByTime(460);

      expect(vibrateMock).toHaveBeenCalledTimes(1);
      expect(vibrateMock).toHaveBeenCalledWith(FLYTT_VIBRASJON_MS);
      expect(menu.classList.contains('is-reordering')).toBe(true);
      expect(document.querySelector('.species-group-item-floating')).not.toBeNull();
      expect(items[1].classList.contains('is-reordering-drag')).toBe(true);

      // Dra '9' opp forbi '8' og slepp -> lagrar ny rekkjefølgje og oppdaterer ikon-rekkjefølgje (🐸🦉)
      const moveEv = new Event('pointermove', { bubbles: true, cancelable: true });
      moveEv.clientX = 50;
      moveEv.clientY = 75;
      moveEv.pointerId = 2;
      window.dispatchEvent(moveEv);
      window.dispatchEvent(new Event('pointerup', { bubbles: true }));

      expect(document.querySelector('.species-group-item-floating')).toBeNull();
      expect(menu.classList.contains('is-reordering')).toBe(false);
      expect(JSON.parse(localStorage.getItem(ORDER_SPECIES_GROUPS_KEY))).toEqual(['9', '8', '1']);
      expect(triggerBtn.textContent.replace(/\s+/g, '')).toBe('🐸🦉');

      // Ny oppstart skal hugsa den lagra rekkjefølgja
      menu.remove();
      document.body.innerHTML = `
        <button type="button" id="species-group-trigger">
          <span id="species-group-icon">🦉</span>
        </button>
      `;
      const trigger2 = document.getElementById('species-group-trigger');
      const icon2 = document.getElementById('species-group-icon');
      trigger2.getBoundingClientRect = () => ({
        top: 12, bottom: 56, left: 316, right: 360, width: 44, height: 44,
      });
      await initArtsgruppeVelger({ currentGroupId: '8', triggerBtn: trigger2, iconEl: icon2 });
      expect(trigger2.textContent.replace(/\s+/g, '')).toBe('🐸🦉');
      trigger2.click();
      const reorderedItems = document.querySelectorAll('.species-group-menu .species-group-menu-item[data-group-id]');
      expect(Array.from(reorderedItems).map((el) => el.dataset.groupId)).toEqual(['9', '8', '1']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('held prøv-igjen aktiv over peikarrørsle til nettlesaren godtek vibrate ved fullført trykk', () => {
    const vibrateMock = vi.fn()
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(true);
    Object.defineProperty(navigator, 'vibrate', { value: vibrateMock, configurable: true });

    const firstOk = utlosFlytteVibrasjon(FLYTT_VIBRASJON_MS);
    expect(firstOk).toBe(false);
    expect(vibrateMock).toHaveBeenCalledTimes(1);
    expect(vibrateMock).toHaveBeenCalledWith(FLYTT_VIBRASJON_MS);

    // pointermove som framleis returnerer false skal IKKJE avbryta lyttaren
    document.dispatchEvent(new Event('pointermove', { bubbles: true }));
    expect(vibrateMock).toHaveBeenCalledTimes(2);

    // touchend som lukkast skal vibrera og rydda opp lyttarane
    document.dispatchEvent(new Event('touchend', { bubbles: true }));
    expect(vibrateMock).toHaveBeenCalledTimes(3);
    expect(vibrateMock).toHaveBeenLastCalledWith(FLYTT_VIBRASJON_MS);

    // Etter vellukka vibrasjon skal ikkje fleire hendingar utløysa nye kall
    document.dispatchEvent(new Event('click', { bubbles: true }));
    expect(vibrateMock).toHaveBeenCalledTimes(3);
  });

  it('spegler ugle-emojien (is-flipped / is-bird) når fugl er vald, men ikkje for andre artsgrupper', async () => {
    currentMockGroups = [
      { id: '8', nameNb: 'Fugler', nameNn: 'Fuglar', icon: '🦉', enabled: true },
      { id: '11', nameNb: 'Pattedyr', nameNn: 'Pattedyr', icon: '🦌', enabled: true },
      { id: '9', nameNb: 'Amfibier og reptiler', nameNn: 'Amfibium og reptil', icon: '🐸', enabled: true },
    ];

    // 1. Init med fugl ('8')
    await initArtsgruppeVelger({ currentGroupId: '8', triggerBtn, iconEl });
    expect(iconEl.textContent).toBe('🦉');
    expect(iconEl.classList.contains('is-flipped')).toBe(true);
    expect(triggerBtn.classList.contains('is-bird')).toBe(true);
    expect(triggerBtn.classList.contains('is-non-bird')).toBe(false);

    // 2. Init med pattedyr ('11') -> ikkje spegvend
    await initArtsgruppeVelger({ currentGroupId: '11', triggerBtn, iconEl });
    expect(iconEl.textContent).toBe('🦌');
    expect(iconEl.classList.contains('is-flipped')).toBe(false);
    expect(triggerBtn.classList.contains('is-bird')).toBe(false);
    expect(triggerBtn.classList.contains('is-non-bird')).toBe(true);

    // 3. Multi-modus med Fugl som primær og Pattedyr som sekundær (🦉 + 🦌)
    localStorage.setItem(MULTI_SELECT_SPECIES_GROUPS_KEY, '1');
    localStorage.setItem(CHECKED_SPECIES_GROUPS_KEY, JSON.stringify(['8', '11']));
    await initArtsgruppeVelger({ currentGroupId: '8', triggerBtn, iconEl });
    expect(iconEl.textContent).toBe('🦉');
    expect(iconEl.classList.contains('is-flipped')).toBe(true);
    let badgeEl = triggerBtn.querySelector('.species-group-multi-label.is-emoji');
    expect(badgeEl).not.toBeNull();
    expect(badgeEl.textContent).toBe('🦌');
    expect(badgeEl.classList.contains('is-flipped')).toBe(false);

    // 4. Multi-modus med Pattedyr som primær og Fugl som sekundær (🦌 + 🦉)
    localStorage.setItem(ORDER_SPECIES_GROUPS_KEY, JSON.stringify(['11', '8', '9']));
    localStorage.setItem(CHECKED_SPECIES_GROUPS_KEY, JSON.stringify(['11', '8']));
    await initArtsgruppeVelger({ currentGroupId: '11', triggerBtn, iconEl });
    expect(iconEl.textContent).toBe('🦌');
    expect(iconEl.classList.contains('is-flipped')).toBe(false);
    badgeEl = triggerBtn.querySelector('.species-group-multi-label.is-emoji');
    expect(badgeEl).not.toBeNull();
    expect(badgeEl.textContent).toBe('🦉');
    expect(badgeEl.classList.contains('is-flipped')).toBe(true);

    // 5. Byt attende til Fugl i enkeltval
    localStorage.removeItem(MULTI_SELECT_SPECIES_GROUPS_KEY);
    localStorage.removeItem(ORDER_SPECIES_GROUPS_KEY);
    await initArtsgruppeVelger({ currentGroupId: '8', triggerBtn, iconEl });
    expect(iconEl.textContent).toBe('🦉');
    expect(iconEl.classList.contains('is-flipped')).toBe(true);
    expect(triggerBtn.classList.contains('is-bird')).toBe(true);
    expect(triggerBtn.classList.contains('is-non-bird')).toBe(false);

    // 6. CSS-regel for transform: scaleX(-1) finst i 3-layout.css
    const css = fs.readFileSync(path.resolve(__dirname, '../../public/css/3-layout.css'), 'utf-8');
    expect(css).toContain('transform: scaleX(-1)');
    expect(css).toContain('.species-group-toggle:not(.is-non-bird) #species-group-icon');
  });

  it('held avkryssingsboks og tekst på same rad for Andrehandsopplysning i både index.html og arter.html', () => {
    for (const rel of ['../../public/index.html', '../../public/arter.html']) {
      const html = fs.readFileSync(path.resolve(__dirname, rel), 'utf-8');
      for (const id of ['extra-secondhand', 'em-secondhand']) {
        const re = new RegExp(`<label[^>]*>\\s*<input[^>]*id="${id}"[^>]*>[\\s\\S]*?<\\/label>`);
        const match = html.match(re);
        expect(match, `${rel} manglar ${id}`).not.toBeNull();
        expect(match[0]).not.toContain('flex-wrap:wrap');
        expect(match[0]).toContain('flex:0 0 auto');
        expect(match[0]).toContain('flex:1 1 auto;min-width:0');
      }
    }
  });

  it('støttar iPad-touch dra-og-slepp på lenkje-artsgrupper sjølv om nettlesaren sender pointercancel', async () => {
    vi.useFakeTimers();
    try {
      const vibrateMock = vi.fn(() => true);
      Object.defineProperty(navigator, 'vibrate', { value: vibrateMock, configurable: true });

      currentMockGroups = [
        { id: '8', nameNb: 'Fugler', nameNn: 'Fuglar', icon: '🦉', enabled: true },
        { id: '9', nameNb: 'Amfibier og reptiler', nameNn: 'Amfibium og reptil', icon: '🐸', enabled: true },
        { id: '1', nameNb: 'Karplanter', nameNn: 'Karplantar', icon: '🌿', enabled: true },
      ];
      const navigateMock = vi.fn();
      triggerBtn.getBoundingClientRect = () => ({
        top: 12, bottom: 56, left: 316, right: 360, width: 44, height: 44,
      });

      await initArtsgruppeVelger({ currentGroupId: '8', triggerBtn, iconEl, navigate: navigateMock });
      triggerBtn.click();

      const menu = document.querySelector('.species-group-menu');
      const items = menu.querySelectorAll('.species-group-menu-item[data-group-id]');
      expect(items[0].tagName).toBe('A');
      expect(Array.from(items).map((el) => el.dataset.groupId)).toEqual(['8', '9', '1']);
      expect(menu.dataset.scrollable).toBe('false');

      items[0].getBoundingClientRect = () => ({ left: 10, right: 200, top: 60, bottom: 104, width: 190, height: 44 });
      items[1].getBoundingClientRect = () => ({ left: 10, right: 200, top: 106, bottom: 150, width: 190, height: 44 });
      items[2].getBoundingClientRect = () => ({ left: 10, right: 200, top: 152, bottom: 196, width: 190, height: 44 });

      const dispatchTouch = (target, type, clientX, clientY, identifier = 7) => {
        const ev = new Event(type, { bubbles: true, cancelable: true });
        const touchObj = { identifier, clientX, clientY, target };
        ev.touches = type === 'touchend' || type === 'touchcancel' ? [] : [touchObj];
        ev.changedTouches = [touchObj];
        target.dispatchEvent(ev);
        return ev;
      };

      // 1. Finger ned på '1' (Karplantar) + Safari pointerdown/pointercancel med pointerType='touch'
      dispatchTouch(items[2], 'touchstart', 50, 170, 7);
      const safariPointerDown = new Event('pointerdown', { bubbles: true });
      safariPointerDown.pointerType = 'touch';
      safariPointerDown.pointerId = 99;
      items[2].dispatchEvent(safariPointerDown);

      vi.advanceTimersByTime(460);
      expect(menu.classList.contains('is-reordering')).toBe(true);
      expect(document.querySelector('.species-group-item-floating')).not.toBeNull();

      // iPadOS Safari kan avbryta peikaren ved loddrett rørsle – det skal IKKJE stoppa touch-drainga
      const safariPointerCancel = new Event('pointercancel', { bubbles: true });
      safariPointerCancel.pointerType = 'touch';
      safariPointerCancel.pointerId = 99;
      window.dispatchEvent(safariPointerCancel);
      expect(menu.classList.contains('is-reordering')).toBe(true);

      // 2. Dra fingeren opp over '8' (Fuglar) -> preventDefault på touchmove + flytt i DOM
      const moveEv = dispatchTouch(window, 'touchmove', 50, 75, 7);
      expect(moveEv.defaultPrevented).toBe(true);

      // 3. Slepp fingeren -> lagra ny rekkjefølgje og avslutt utan å navigera
      dispatchTouch(window, 'touchend', 50, 75, 7);
      expect(JSON.parse(localStorage.getItem(ORDER_SPECIES_GROUPS_KEY))).toEqual(['1', '8', '9']);
      expect(menu.classList.contains('is-reordering')).toBe(false);

      const postDragClick = new MouseEvent('click', { bubbles: true, cancelable: true });
      items[2].dispatchEvent(postDragClick);
      expect(postDragClick.defaultPrevented).toBe(true);
      expect(navigateMock).not.toHaveBeenCalled();

      const layoutCss = fs.readFileSync(path.resolve(__dirname, '../../public/css/3-layout.css'), 'utf-8');
      expect(layoutCss).toContain('.species-group-menu[data-scrollable="false"] .species-group-menu-item');
      expect(layoutCss).toContain('-webkit-user-drag: none;');
    } finally {
      vi.useRealTimers();
    }
  });

  it('oppdaterer primærikonet i header-knappen dynamisk når aktiv artsgruppe endrar seg via fleirvalsøk', async () => {
    currentMockGroups = [
      { id: '8', nameNb: 'Fugler', nameNn: 'Fuglar', icon: '🦉', enabled: true },
      { id: '14', nameNb: 'Fisker', nameNn: 'Fiskar', icon: '🐟', enabled: true },
      { id: '4', nameNb: 'Sopp', nameNn: 'Sopp', icon: '🍄', enabled: true },
    ];
    localStorage.setItem(MULTI_SELECT_SPECIES_GROUPS_KEY, '1');
    localStorage.setItem(CHECKED_SPECIES_GROUPS_KEY, JSON.stringify(['8', '14']));

    await initArtsgruppeVelger({ currentGroupId: '8', triggerBtn, iconEl });
    expect(iconEl.textContent).toBe('🦉');
    let badge = triggerBtn.querySelector('.species-group-multi-label.is-emoji');
    expect(badge?.textContent).toBe('🐟');

    // Brukaren søkjer opp ein fisk (havpadde) -> Fisk blir primærikon og Fugl blir sekundær
    document.dispatchEvent(new CustomEvent('speciesgroup:active-changed', {
      detail: { groupId: '14' },
    }));
    expect(iconEl.textContent).toBe('🐟');
    expect(iconEl.classList.contains('is-flipped')).toBe(false);
    badge = triggerBtn.querySelector('.species-group-multi-label.is-emoji');
    expect(badge?.textContent).toBe('🦉');
    expect(badge?.classList.contains('is-flipped')).toBe(true);
    expect(localStorage.getItem(ACTIVE_SPECIES_GROUP_KEY)).toBe('14');

    // Med 3+ avhuka grupper skal +2 framleis visast når aktiv gruppe byter til sopp
    localStorage.setItem(CHECKED_SPECIES_GROUPS_KEY, JSON.stringify(['8', '14', '4']));
    document.dispatchEvent(new CustomEvent('speciesgroup:active-changed', {
      detail: { groupId: '4' },
    }));
    expect(iconEl.textContent).toBe('🍄');
    const countBadge = triggerBtn.querySelector('.species-group-multi-label');
    expect(countBadge?.textContent).toBe('+2');
  });

  it('nullstiller eksplisitt aktiv gruppe når aktiv ikkje-fugl blir huka av i fleirval så knappen viser fugl med ein gong', async () => {
    currentMockGroups = [
      { id: '8', nameNb: 'Fugler', nameNn: 'Fuglar', icon: '🦉', enabled: true },
      { id: '14', nameNb: 'Fisker', nameNn: 'Fiskar', icon: '🐟', enabled: true },
    ];
    localStorage.setItem(MULTI_SELECT_SPECIES_GROUPS_KEY, '1');
    localStorage.setItem(CHECKED_SPECIES_GROUPS_KEY, JSON.stringify(['8', '14']));
    triggerBtn.getBoundingClientRect = () => ({
      top: 12, bottom: 56, left: 316, right: 360, width: 44, height: 44,
    });

    await initArtsgruppeVelger({ currentGroupId: '8', triggerBtn, iconEl });
    document.dispatchEvent(new CustomEvent('speciesgroup:active-changed', {
      detail: { groupId: '14' },
    }));
    expect(iconEl.textContent).toBe('🐟');
    expect(triggerBtn.classList.contains('is-bird')).toBe(false);

    triggerBtn.click();
    const cb14 = document.querySelector('.species-group-menu input[data-group-id="14"]');
    expect(cb14).not.toBeNull();
    cb14.checked = false;
    cb14.dispatchEvent(new Event('change', { bubbles: true }));

    expect(iconEl.textContent).toBe('🦉');
    expect(iconEl.classList.contains('is-flipped')).toBe(true);
    expect(triggerBtn.classList.contains('is-bird')).toBe(true);
    expect(triggerBtn.classList.contains('is-non-bird')).toBe(false);
    expect(JSON.parse(localStorage.getItem(CHECKED_SPECIES_GROUPS_KEY))).toEqual(['8']);
  });
});
