import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '../..');
const helpHtml = fs.readFileSync(path.join(ROOT, 'public/help.html'), 'utf-8');
const swJs = fs.readFileSync(path.join(ROOT, 'public/sw.js'), 'utf-8');
const feltCss = fs.readFileSync(path.join(ROOT, 'public/css/8-felt-layout.css'), 'utf-8');
const nbJs = fs.readFileSync(path.join(ROOT, 'public/js/i18n/nb.js'), 'utf-8');
const nnJs = fs.readFileSync(path.join(ROOT, 'public/js/i18n/nn.js'), 'utf-8');

describe('Hjelpesida (public/help.html)', () => {
  it('viser farga vipe-logo frilagd i mørk modus og forskyve litt til venstre i både bokmål og nynorsk og mellomlagrar han i Service Worker', () => {
    const matches = helpHtml.match(/src="\/img\/kryss-vipe-farge\.png"/g) || [];
    expect(matches).toHaveLength(2);
    expect(helpHtml).toMatch(/\.help-logo\s*\{[^}]*background:\s*transparent;[^}]*transform:\s*translateX\(-20px\);/);
    expect(helpHtml).not.toMatch(/\.help-logo\s*\{[^}]*background:\s*#ffffff;/);
    expect(helpHtml).toMatch(/\.help-logo-wrap\s*\{[^}]*linear-gradient\(to bottom/);
    expect(helpHtml).toMatch(/\.help-logo-wrap\s*\{[^}]*radial-gradient/);
    expect(helpHtml).not.toContain('/img/vipe-logo.png');
    expect(helpHtml).not.toContain('image_c6967b99');
    expect(swJs).toContain("'/img/kryss-vipe-farge.png'");
  });

  it('sikrar leseleg kontrast for nøytrale tasteknappar i lyst/reint tema og held inline-lenkjer/ikon på éi linje i kom-i-gang-stega', () => {
    expect(helpHtml).toMatch(/body\.theme-light code\s*\{[^}]*color:\s*#141412;/);
    expect(helpHtml).toMatch(/body\.theme-light\.theme-clean code\s*\{[^}]*color:\s*#111827;/);
    expect(helpHtml).toContain('.qs-step > div > strong:first-child');
    expect(helpHtml).not.toMatch(/^\s*\.qs-step strong\s*\{/m);
  });

  it('viser berre den samla modus-/nettverkskapselen (9px hjørne) og rett farge for etterregistrering', () => {
    const capsuleMatches = helpHtml.match(/class="help-mode-capsule"/g) || [];
    expect(capsuleMatches).toHaveLength(2);
    expect(helpHtml).toMatch(/\.help-mode-pill\s*\{[^}]*border-radius:\s*9px 0 0 9px;/);
    expect(helpHtml).toContain('Etterreg. (gul/oransje)');
    expect(helpHtml).not.toContain('Etterreg. (gul)');
  });

  it('brukar appen sitt eige ikonsett og samsvarar med GUI-plasseringar', () => {
    expect(helpHtml).toContain('ic-detaljer-grid');
    expect(helpHtml).toContain('ic-list-send');
    expect(helpHtml).toContain('ic-login-demo');
    expect(helpHtml).not.toContain('Detaljer ▾');
    expect(helpHtml).not.toContain('Detaljar ▾');
    expect(helpHtml).not.toContain('🕐');
    expect(helpHtml).not.toContain('oppe til venstre på kartet');
    expect(helpHtml).not.toContain('☰ Meny');
  });

  it('forklarer private lokalitetar med eigne lokalitetar i både bokmål og nynorsk, og dokumenterer alle artsgrupper', () => {
    expect(helpHtml).toContain('Hvorfor private lokaliteter?');
    expect(helpHtml).toContain('Kvifor private lokalitetar?');
    expect(helpHtml).toContain('dine egne lokaliteter');
    expect(helpHtml).toContain('dine eigne lokalitetar');
    expect(helpHtml).toContain('alle artsgruppene som er rapporterbare på Artsobservasjoner');
    expect(helpHtml).not.toContain('andre artsgrupper enn fugl');
    expect(helpHtml).not.toContain('Denne funksjonaliteten vart fjerna');
  });

  it('skildrar begge vegane for å oppretta ny lokalitet i samsvar med GUI og held bokmål fritt for Detaljar', () => {
    const bokmalDel = helpHtml.split('<template id="help-card-nn">')[0];
    expect(bokmalDel).not.toContain('Detaljar');
    expect(bokmalDel).not.toContain('⋯-menyen');
    expect(helpHtml).toContain('Punktobservasjon');
    expect(helpHtml).toContain('25–500 m');
  });

  it('dokumenterer Snakk-fana, rette modaltekstar, ingen {dato}-plasshaldar og rett bokmål for sjølvlærande talegjenkjenning', () => {
    const [bokmalDel, nynorskDel] = helpHtml.split('<template id="help-card-nn">');
    expect(bokmalDel).toContain('<strong>Snakk</strong>');
    expect(nynorskDel).toContain('<strong>Snakk</strong>');

    expect(bokmalDel).toContain('<strong>Velg antall</strong>');
    expect(bokmalDel).toContain('<strong>Marker som estimert (ca)</strong>');
    expect(bokmalDel).not.toContain('Vel antall');
    expect(helpHtml).not.toContain('(eller <strong>Ferdig</strong>)');
    expect(helpHtml).not.toContain('{dato}');

    expect(bokmalDel).toContain('Selvlærende talegjenkjenning');
    expect(bokmalDel).toContain('Synkroniser tale-tekstpar mellom enheter');
    expect(bokmalDel).toContain('Last ned liste');
    expect(bokmalDel).toContain('Importer liste');
    expect(bokmalDel).not.toContain('Del anonyme talerettinger');
    expect(bokmalDel).not.toContain('Sjølvlærande talegjenkjenning');
    expect(nynorskDel).toContain('Sjølvlærande talegjenkjenning');
    expect(nynorskDel).toContain('Synkroniser tale-tekstpar mellom einingar');
    expect(nynorskDel).not.toContain('Del anonyme talerettingar');
    expect(nbJs).toContain("'settings.speech_learning.heading': 'Selvlærende talegjenkjenning'");
    expect(nbJs).toContain("'settings.speech_learning.sync_label': 'Synkroniser tale-tekstpar mellom enheter'");
    expect(nbJs).not.toContain('settings.speech_learning.share_label');
    expect(nnJs).toContain("'settings.speech_learning.sync_label': 'Synkroniser tale-tekstpar mellom einingar'");
    expect(nnJs).not.toContain('settings.speech_learning.share_label');
    expect(nbJs).not.toContain('settings.allow_estimated_count');
    expect(nnJs).not.toContain('settings.allow_estimated_count');
  });

  it('dokumenterer at Tidlegare sende fungerer med AO3, og held bokmål og nynorsk synkroniserte om redigering, galleri og mikrofonval', () => {
    const [bokmalDel, nynorskDel] = helpHtml.split('<template id="help-card-nn">');
    for (const del of [bokmalDel, nynorskDel]) {
      expect(del).not.toContain('krever AO2-innlogging');
      expect(del).not.toContain('krev AO2-innlogging');
      expect(del).not.toContain('endres ikke i enkeltfunn-vinduet');
      expect(del).toContain('<strong>AO3-innlogging</strong>');
      expect(del).toContain('<strong>Dato og klokkeslett</strong>');
      expect(del).toContain('<strong>Lokalitet</strong>');
      expect(del).toContain('<strong>Vis galleri</strong>');
      expect(del).toContain('<strong>Mikrofon for talesøk</strong>');
    }
    expect(nynorskDel).toContain('<strong>Lagra og publiser</strong>');
    expect(bokmalDel).toContain('<strong>Lagre og publiser</strong>');
  });

  it('viser nummerert innhaldsliste i same rekkjefølgje som hjelpeseksjonane i både bokmål og nynorsk', () => {
    const [bokmalDel, nynorskDel] = helpHtml.split('<template id="help-card-nn">');
    for (const del of [bokmalDel, nynorskDel]) {
      const navMatch = del.match(/<nav class="toc"[\s\S]*?<\/nav>/);
      expect(navMatch).toBeTruthy();
      const navHtml = navMatch[0];
      expect(navHtml).toContain('<ol class="toc-list">');
      const tocIds = [...navHtml.matchAll(/<a href="#([^"]+)">/g)].map(m => m[1]);
      const headingIds = [...del.matchAll(/<h2 id="([^"]+)">/g)].map(m => m[1]);
      expect(tocIds).toEqual(headingIds);
      const nums = [...navHtml.matchAll(/class="toc-num"[^>]*>(\d+)\.</g)].map(m => Number(m[1]));
      expect(nums).toEqual(tocIds.map((_, i) => i + 1));
    }
  });
});

describe('Innloggingsmerke i toppheader og lenkje på Tidlegare sende', () => {
  it('viser #ao-status-dot i tommel-layout med liten grøn sirkel for pålogga brukar', () => {
    expect(feltCss).not.toMatch(/body\.layout-tommel\.page-report\s+#ao-status-dot\s*\{\s*display:\s*none/m);
    expect(feltCss).toMatch(/body\.layout-tommel\.page-report\s+\.app-header\s+#ao-status-dot\s*\{[^}]*display:\s*inline-flex;/);
    expect(feltCss).toMatch(/body\.layout-tommel\.page-report\s+\.app-header\s+#ao-status-dot\.online\s*\{[^}]*background:\s*var\(--felt-header-online\);/);
    expect(feltCss).toContain('--felt-header-online: #10b981;');
    expect(feltCss).toContain('--felt-header-online: #15803d;');
  });

  it('lenkjer sendt.not_logged_in til innloggingssida (/profil.html) på både bokmål og nynorsk', () => {
    const nbLine = nbJs.match(/'sendt\.not_logged_in':[^\n]+/)?.[0] || '';
    const nnLine = nnJs.match(/'sendt\.not_logged_in':[^\n]+/)?.[0] || '';
    expect(nbLine).toContain('href="/profil.html"');
    expect(nnLine).toContain('href="/profil.html"');
    expect(nbLine).not.toContain('/settings.html');
    expect(nnLine).not.toContain('/settings.html');
  });

  it('brukar Logg inn (/profil.html) og Stadfest/Bekreft AO-konto i arbeidsliste-dialogen og help.html', () => {
    const indexHtml = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf-8');
    const arterHtml = fs.readFileSync(path.join(ROOT, 'public/arter.html'), 'utf-8');
    for (const html of [indexHtml, arterHtml]) {
      expect(html).toContain('id="arbeidsliste-innstillinger" href="/profil.html" data-i18n="index.arbeidsliste.logg_inn_side"');
      expect(html).toContain('id="arbeidsliste-logg-inn" data-i18n="index.arbeidsliste.logg_inn"');
      expect(html).not.toContain('id="arbeidsliste-innstillinger" href="/settings.html"');
    }
    expect(nbJs).toContain("'index.arbeidsliste.logg_inn': 'Bekreft AO-konto'");
    expect(nnJs).toContain("'index.arbeidsliste.logg_inn': 'Stadfest AO-konto'");
    expect(nbJs).toContain("'index.arbeidsliste.logg_inn_side': 'Logg inn'");
    expect(nnJs).toContain("'index.arbeidsliste.logg_inn_side': 'Logg inn'");
    expect(nnJs).toContain("'transfer.server_invalid_observation_fields': 'Observasjon {n} har felt som ikkje kan overførast.'");

    const [bokmalDel, nynorskDel] = helpHtml.split('<template id="help-card-nn">');
    expect(bokmalDel).toContain('<strong>Bekreft AO-konto</strong>');
    expect(nynorskDel).toContain('<strong>Stadfest AO-konto</strong>');
  });
});

