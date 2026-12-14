import { describe, it, expect, beforeEach, vi } from 'vitest';

const mockGroups = Array.from({ length: 22 }, (_, i) => ({
  id: String(i + 1),
  nameNb: `Gruppe ${i + 1}`,
  nameNn: `Gruppe ${i + 1}`,
  icon: '🌿',
  enabled: true,
}));

vi.mock('../../public/js/api.js?v=v1.75.5', () => ({
  loadSpeciesGroupsIndex: vi.fn(async () => ({
    defaultGroupId: '8',
    groups: mockGroups,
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

describe('species-group-nav – rullbar mobilmeny for mange artsgrupper', () => {
  let triggerBtn;
  let iconEl;

  beforeEach(() => {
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

  it('rendrar rullbar meny med minst 44px treffflate og avgrensa høgde på mobil', async () => {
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
    expect(menu.style.overflowY).toBe('auto');
    expect(menu.style.overscrollBehavior).toBe('contain');
    expect(menu.style.top).toBe('62px');
    expect(menu.style.bottom).toBe('auto');
    expect(parseInt(menu.style.maxHeight, 10)).toBeLessThanOrEqual(420);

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
    expect(parseInt(menu.style.maxHeight, 10)).toBeLessThanOrEqual(420);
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
});
