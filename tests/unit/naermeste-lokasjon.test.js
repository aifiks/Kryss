import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { naermesteLokalitet, finnNaermeste, velgNaermesteLokalitet } from '../../public/js/location.js';
import { showToast } from '../../public/js/ui.js';

describe('næraste lokalitet med eitt trykk', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('app_language_v1', 'nn');
    localStorage.setItem('ao_username', 'test@example.no');
    localStorage.setItem('ao_tokens', JSON.stringify({ loginToken: 'tok', authCookie: 'cook', userId: '42' }));
    document.body.innerHTML = '';
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('naermesteLokalitet vel lokaliteten med kortast avstand', () => {
    const pos = { lat: 60.393, lon: 5.323 };
    const res = naermesteLokalitet(pos, [
      { id: 1, name: 'Langt vekke', lat: 60.41, lon: 5.323 },
      { id: 2, name: 'Rett ved', lat: 60.3932, lon: 5.3231 },
      { id: 3, name: 'Utan koordinatar' },
    ]);
    expect(res.site.id).toBe(2);
    expect(res.site.name).toBe('Rett ved');
    expect(res.avstand).toBeLessThan(30);
  });

  it('finnNaermeste for ikkje-fugl (onlyPrivate) vurderer berre eigne private lokalitetar', async () => {
    localStorage.setItem('ao_private_sites', JSON.stringify({
      ts: Date.now(),
      sites: [
        { id: 901, name: 'Min private hage', lat: 60.3931, lon: 5.3231, isPrivate: true },
        { id: 902, name: 'Hytta langt borte', lat: 61.5, lon: 6.0, isPrivate: true },
      ],
    }));
    const res = await finnNaermeste({ lat: 60.393, lon: 5.323 }, { onlyPrivate: true });
    expect(res.feil).toBeUndefined();
    expect(res.site.id).toBe(901);
    expect(res.site.isMine).toBe(true);
  });

  it('velgNaermesteLokalitet kallar settLokalitet og viser stor toast med namn og avstand', async () => {
    localStorage.setItem('ao_private_sites', JSON.stringify({
      ts: Date.now(),
      sites: [{ id: 55, name: 'Herdla fort', lat: 60.3931, lon: 5.3231, isPrivate: true }],
    }));
    const appState = { currentPosition: { lat: 60.393, lon: 5.323, isFallback: false } };
    const settLokalitet = vi.fn();
    await velgNaermesteLokalitet({ appState, settLokalitet, onlyPrivate: true });

    expect(settLokalitet).toHaveBeenCalledWith('Herdla fort', 55, true, expect.objectContaining({ id: 55 }));
    const toast = document.getElementById('registered-toast');
    expect(toast).not.toBeNull();
    expect(toast.textContent).toContain('Herdla fort');
    expect(toast.textContent).toContain('m unna');
    expect(toast.style.borderWidth).toBe('4px');
  });

  it('showToast med stor gir tjukkare ramme, og neste vanlege toast får vanleg utsjånad att', () => {
    showToast('Herdla', { raw: true, stor: true });
    const toast = document.getElementById('registered-toast');
    expect(toast.style.borderWidth).toBe('4px');
    showToast('Gråsporv');
    expect(toast.style.borderWidth).toBe('2px');
    expect(toast.style.width).toBe('');
  });
});
