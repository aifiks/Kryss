import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import nb from '../../public/js/i18n/nb.js';
import nn from '../../public/js/i18n/nn.js';
import en from '../../public/js/i18n/en.js';

const PUBLIC = join(__dirname, '..', '..', 'public');

describe('hjelpen etter avvist AO-innlogging på profilsida', () => {
  const doc = new DOMParser().parseFromString(readFileSync(join(PUBLIC, 'profil.html'), 'utf8'), 'text/html');
  const blokk = doc.getElementById('ao-login-hjelp');

  it('er skjult frå start, og AO-lenkjene opnar i ny fane med noopener', () => {
    expect(blokk).not.toBeNull();
    expect(blokk.hidden).toBe(true);
    const lenker = [...blokk.querySelectorAll('a[href^="https://"]')];
    expect(lenker).toHaveLength(2);
    for (const a of lenker) {
      expect(a.getAttribute('target')).toBe('_blank');
      expect(a.getAttribute('rel')).toContain('noopener');
    }
  });

  it('har alle tekstar på bokmål, nynorsk og engelsk og nemner Kryss', () => {
    for (const { dataset } of blokk.querySelectorAll('[data-i18n]')) {
      for (const ordbok of [nb, nn, en]) {
        expect(ordbok[dataset.i18n], dataset.i18n).toBeTruthy();
      }
    }
    expect(nb['profile.login_help.step1']).toContain('Kryss');
    expect(nn['profile.login_help.step1']).toContain('Kryss');
    expect(en['profile.login_help.step1']).toContain('Kryss');
  });
});
