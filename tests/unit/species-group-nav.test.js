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

vi.mock('../../public/js/api.js?v=v1.75.5', () => ({
  loadSpeciesGroupsIndex: vi.fn(async () => ({
    defaultGroupId: '8',
    groups: currentMockGroups,
  })),
}));

vi.mock('../../public/js/gruppe-skjema.js?v=v1.75.5', () => ({
  artsgruppeVisningsnavn: (g) => g.nameNn || g.nameNb,
}));

vi.mock('../../public/js/storage.js?v=v1.75.5', () => ({
  isNynorsk: () => true,
}));

vi.mock('../../public/js/i18n.js?v=v1.75.5', () => ({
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

import { initArtsgruppeVelger } from '../../public/js/species-group-nav.js';
import {
  VISIBLE_SPECIES_GROUPS_KEY,
  MULTI_SELECT_SPECIES_GROUPS_KEY,
  CHECKED_SPECIES_GROUPS_KEY,
} from '../../public/js/species-group-prefs.js';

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
});
