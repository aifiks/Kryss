import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { initCoObserverPicker } from '../../public/js/coobserver-picker.js';
import { saveLanguage, saveMedobs } from '../../public/js/storage.js';

describe('coobserver-picker språk', () => {
  let container, newNameInput, addBtn;

  beforeEach(() => {
    document.body.innerHTML = '';
    container = document.createElement('div');
    newNameInput = document.createElement('input');
    addBtn = document.createElement('button');
    document.body.appendChild(container);
    document.body.appendChild(newNameInput);
    document.body.appendChild(addBtn);
    saveMedobs([]);
    localStorage.removeItem('ao_tokens');
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('viser "Ingen medobservatørar er lagde til – legg til under." når nynorsk er aktivt og ingen medobs finnes', () => {
    saveLanguage('nn');
    const picker = initCoObserverPicker({ container, newNameInput, addBtn });
    picker.setSelected([]);
    expect(container.textContent).toBe('Ingen medobservatørar er lagde til – legg til under.');
  });

  it('viser "Ingen medobservatører lagt til ennå — legg til under." når bokmål er aktivt', () => {
    saveLanguage('nb');
    const picker = initCoObserverPicker({ container, newNameInput, addBtn });
    picker.setSelected([]);
    expect(container.textContent).toBe('Ingen medobservatører lagt til ennå — legg til under.');
  });

  it('varsler brukerens valg og tillegg uten å varsle ved forhåndsutfylling', () => {
    let endringer = 0;
    const picker = initCoObserverPicker({ container, newNameInput, addBtn }, () => { endringer++; });
    saveMedobs([{ name: 'Anne', alias: 'anne', active: false }]);
    picker.setSelected([]);
    expect(endringer).toBe(0);
    container.querySelector('input').click();
    expect(picker.getSelected()).toEqual([{ name: 'Anne', alias: 'anne' }]);
    expect(endringer).toBe(1);
    newNameInput.value = 'Per';
    addBtn.click();
    expect(endringer).toBe(2);
    expect(picker.getSelected()).toHaveLength(2);
  });

  it('viser mellomrom før stadnamn og let brukaren velja einaste treff med klikk, Enter eller Legg til', async () => {
    vi.useFakeTimers();
    localStorage.setItem('ao_tokens', JSON.stringify({ ao3Cookies: { s: 'ok' }, ao3UserId: 17 }));
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [
        { id: 4321, name: 'Marit Djønne', alias: 'maritd', city: 'Bremnes', isCoObserver: false },
      ],
    }));

    saveMedobs([{ name: 'Marit Djønne', alias: 'gammalt-alias', active: false }]);
    const picker = initCoObserverPicker({ container, newNameInput, addBtn });
    picker.setSelected([{ name: 'Marit Djønne', alias: 'gammalt-alias' }]);

    newNameInput.value = 'Marit dj';
    newNameInput.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(450);

    const item = document.querySelector('.medobs-ac-item');
    expect(item).not.toBeNull();
    // Mellomrom mellom etternamn og stadnamn (ikkje «Marit DjønneBremnes»)
    expect(item.textContent).toBe('Marit Djønne Bremnes');

    // Trykk (click) på treffet skal velja personen og lagra nytt alias + ao3Id
    item.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(newNameInput.value).toBe('');
    expect(picker.getSelected()).toEqual([{ name: 'Marit Djønne', alias: 'maritd', ao3Id: 4321 }]);

    // Søk på nytt og trykk «Legg til» på det einaste treffet
    newNameInput.value = 'Marit dj';
    newNameInput.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(450);
    addBtn.click();
    expect(newNameInput.value).toBe('');
    expect(picker.getSelected()).toEqual([{ name: 'Marit Djønne', alias: 'maritd', ao3Id: 4321 }]);

    // Søk på nytt og trykk Enter utan piltast — skal velja det einaste treffet
    newNameInput.value = 'Marit dj';
    newNameInput.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(450);
    newNameInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(newNameInput.value).toBe('');
    expect(picker.getSelected()).toEqual([{ name: 'Marit Djønne', alias: 'maritd', ao3Id: 4321 }]);
  });

  it('sendt.html stilar medobs-dropdown også i Endre-modalen (.gruppe-medobs-sok)', () => {
    const html = readFileSync(resolve(process.cwd(), 'public/sendt.html'), 'utf-8');
    expect(html).toContain('.gruppe-medobs-sok .medobs-ac-list');
    expect(html).toContain('.gruppe-medobs-sok .ac-city');
    expect(html).toContain('.em-rad input:not([type="checkbox"]):not([type="radio"])');
  });
});
