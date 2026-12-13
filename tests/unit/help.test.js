import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '../..');
const helpHtml = fs.readFileSync(path.join(ROOT, 'public/help.html'), 'utf-8');
const swJs = fs.readFileSync(path.join(ROOT, 'public/sw.js'), 'utf-8');

describe('Hjelpesida (public/help.html)', () => {
  it('viser farga vipe-logo øvst i både bokmål og nynorsk og mellomlagrar han i Service Worker', () => {
    const matches = helpHtml.match(/src="\/assets\/aistudio\/Kryss-vipe_b967cb90\.png"/g) || [];
    expect(matches).toHaveLength(2);
    expect(helpHtml).not.toContain('/img/vipe-logo.png');
    expect(helpHtml).not.toContain('image_c6967b99');
    expect(swJs).toContain("'/assets/aistudio/Kryss-vipe_b967cb90.png'");
  });

  it('sikrar leseleg kontrast for kode-piller i lyst/reint tema og held inline-lenkjer/ikon på éi linje i kom-i-gang-stega', () => {
    expect(helpHtml).toMatch(/body\.theme-light code\s*\{[^}]*color:\s*#1d4ed8;/);
    expect(helpHtml).toMatch(/body\.theme-light\.theme-clean code\s*\{[^}]*color:\s*#111827;/);
    expect(helpHtml).toContain('.qs-step > div > strong:first-child');
    expect(helpHtml).not.toMatch(/^\s*\.qs-step strong\s*\{/m);
  });

  it('viser berre den samla modus-/nettverkskapselen og rett farge for etterregistrering', () => {
    const capsuleMatches = helpHtml.match(/class="help-mode-capsule"/g) || [];
    expect(capsuleMatches).toHaveLength(2);
    expect(helpHtml).toContain('Etterreg. (gul/oransje)');
    expect(helpHtml).not.toContain('Etterreg. (gul)');
  });

  it('forklarer private lokalitetar med eigne lokalitetar og andre artsgrupper i både bokmål og nynorsk', () => {
    expect(helpHtml).toContain('Hvorfor private lokaliteter?');
    expect(helpHtml).toContain('Kvifor private lokalitetar?');
    expect(helpHtml).toContain('andre artsgrupper enn fugl');
    expect(helpHtml).not.toContain('Denne funksjonaliteten vart fjerna');
  });

  it('skildrar begge vegane for å oppretta ny lokalitet i samsvar med GUI og held bokmål fritt for Detaljar', () => {
    const bokmalDel = helpHtml.split('<template id="help-card-nn">')[0];
    expect(bokmalDel).not.toContain('Detaljar');
    expect(bokmalDel).not.toContain('⋯-menyen');
    expect(helpHtml).toContain('Punktobservasjon');
    expect(helpHtml).toContain('25–500 m');
  });
});
