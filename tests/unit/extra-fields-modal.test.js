import { describe, it, expect, beforeEach, vi } from 'vitest';

const store = {};
vi.stubGlobal('localStorage', {
  getItem: vi.fn((k) => store[k] ?? null),
  setItem: vi.fn((k, v) => { store[k] = String(v); }),
  removeItem: vi.fn((k) => { delete store[k]; }),
});

function setupDom() {
  document.body.innerHTML = `
    <button type="button" id="extra-fields-open-btn"></button>
    <div id="extra-fields-modal" style="display:none;">
      <textarea id="extra-comment"></textarea>
      <input type="checkbox" id="extra-uncertain" />
      <input type="checkbox" id="extra-not-spontaneous" />
      <input type="checkbox" id="extra-interesting" />
      <input type="checkbox" id="extra-not-refound" />
      <input type="checkbox" id="extra-not-found" />
      <input type="checkbox" id="extra-secondhand" />
      <input type="date" id="extra-hide-until" />
      <textarea id="extra-private-comment"></textarea>
      <input id="extra-project" type="text" />
      <button type="button" id="extra-project-clear"></button>
      <ul id="extra-project-list"></ul>
      <input id="extra-photo" type="file" />
      <input type="hidden" id="extra-photo-value" />
      <button type="button" id="extra-photo-pick-btn"></button>
      <button type="button" id="extra-photo-paste-btn"></button>
      <button type="button" id="extra-photo-edit-btn"></button>
      <div id="extra-photo-preview-wrap"></div>
      <img id="extra-photo-preview" />
      <button type="button" id="extra-photo-remove-btn"></button>
      <button type="button" id="extra-fields-close-btn"></button>
    </div>
  `;
}

describe('extra-fields-modal.js — telling av aktive detaljer', () => {
  beforeEach(() => {
    vi.resetModules();
    Object.keys(store).forEach((k) => delete store[k]);
    setupDom();
  });

  it('teller andrehåndsopplysning og alle øvrige detaljer inn i extraCount og has-extra', async () => {
    await import('../../public/js/extra-fields-modal.js');

    const openBtn = document.getElementById('extra-fields-open-btn');
    const secondhand = document.getElementById('extra-secondhand');
    const uncertain = document.getElementById('extra-uncertain');

    expect(openBtn.dataset.extraCount).toBe('0');
    expect(openBtn.classList.contains('has-extra')).toBe(false);

    secondhand.checked = true;
    secondhand.dispatchEvent(new Event('change'));
    expect(openBtn.dataset.extraCount).toBe('1');
    expect(openBtn.classList.contains('has-extra')).toBe(true);

    uncertain.checked = true;
    uncertain.dispatchEvent(new Event('change'));
    expect(openBtn.dataset.extraCount).toBe('2');

    secondhand.checked = false;
    uncertain.checked = false;
    document.dispatchEvent(new CustomEvent('obs:extra-felt-nullstilt'));
    expect(openBtn.dataset.extraCount).toBe('0');
    expect(openBtn.classList.contains('has-extra')).toBe(false);
  });
});
