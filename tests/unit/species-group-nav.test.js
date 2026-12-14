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

import { initArtsgruppeVelger } from '../../public/js/species-group-nav.js';

describe('species-group-nav – artsgruppemeny utan unødig rulling', () => {
  let triggerBtn;
  let iconEl;

  beforeEach(() => {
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
