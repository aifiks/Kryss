import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '../..');
const helpHtml = fs.readFileSync(path.join(ROOT, 'public/help.html'), 'utf-8');
const swJs = fs.readFileSync(path.join(ROOT, 'public/sw.js'), 'utf-8');
const feltCss = fs.readFileSync(path.join(ROOT, 'public/css/8-felt-layout.css'), 'utf-8');
const nbJs = fs.readFileSync(path.join(ROOT, 'public/js/i18n/nb.js'), 'utf-8');
const nnJs = fs.readFileSync(path.join(ROOT, 'public/js/i18n/nn.js'), 'utf-8');

function splitHelpTemplates(html) {
  const [bokmalDel, afterNb = ''] = html.split('<template id="help-card-nn">');
  const [nynorskRaw, afterNn = ''] = afterNb.split('<template id="help-card-en">');
  return {
    bokmalDel,
    nynorskDel: nynorskRaw.split('</template>')[0],
    engelskDel: afterNn.split('</template>')[0],
  };
}

describe('Hjelpesida (public/help.html)', () => {
  it('viser farga vipe-logo frilagd i mørk modus og forskyve litt til venstre i både bokmål, nynorsk og engelsk og mellomlagrar han i Service Worker', () => {
    const matches = helpHtml.match(/src="\/img\/kryss-vipe-farge\.png"/g) || [];
    expect(matches).toHaveLength(3);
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
    expect(capsuleMatches).toHaveLength(3);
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
    const { bokmalDel, nynorskDel } = splitHelpTemplates(helpHtml);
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
    const { bokmalDel, nynorskDel } = splitHelpTemplates(helpHtml);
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

  it('viser nummerert innhaldsliste i same rekkjefølgje som hjelpeseksjonane i bokmål, nynorsk og engelsk', () => {
    const { bokmalDel, nynorskDel, engelskDel } = splitHelpTemplates(helpHtml);
    for (const del of [bokmalDel, nynorskDel, engelskDel]) {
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

  it('har Installer app som punkt 1, med «Vis mer»-steg, «Legg til»-knapp og «Legg til på Hjem-skjerm» i bokmål, nynorsk og engelsk', () => {
    const { bokmalDel, nynorskDel, engelskDel } = splitHelpTemplates(helpHtml);
    expect(helpHtml).toMatch(/\.glyph-ios-add\s*\{[^}]*background:\s*#3b82f6;/);
    for (const del of [bokmalDel, nynorskDel]) {
      const tocIds = [...del.match(/<nav class="toc"[\s\S]*?<\/nav>/)[0].matchAll(/<a href="#([^"]+)">/g)].map(m => m[1]);
      const headingIds = [...del.matchAll(/<h2 id="([^"]+)">/g)].map(m => m[1]);
      expect(tocIds[0]).toBe('installer');
      expect(headingIds[0]).toBe('installer');
      expect(del).toContain('<strong>«Vis mer»</strong>');
      expect(del).toContain('glyph-round');
      expect(del).toContain('<strong>«Legg til på Hjem-skjerm»</strong>');
      expect(del).toContain('<span class="glyph-ios-add">Legg til</span>');
      expect(del).not.toContain('Heim-skjerm');
    }
    const enTocIds = [...engelskDel.match(/<nav class="toc"[\s\S]*?<\/nav>/)[0].matchAll(/<a href="#([^"]+)">/g)].map(m => m[1]);
    const enHeadingIds = [...engelskDel.matchAll(/<h2 id="([^"]+)">/g)].map(m => m[1]);
    expect(enTocIds[0]).toBe('installer');
    expect(enHeadingIds[0]).toBe('installer');
    expect(engelskDel).toContain('<span class="glyph-ios-add">Add</span>');
    expect(engelskDel).toContain('<strong>“Show more”</strong>');
    expect(engelskDel).toContain('<strong>“Add to Home Screen”</strong>');
    expect(engelskDel).not.toContain('Vis mer');
    expect(engelskDel).not.toContain('Legg til på Hjem-skjerm');
    expect(engelskDel).not.toContain('<span class="glyph-ios-add">Legg til</span>');
    expect(engelskDel).toContain('<strong>Verify AO account</strong>');
    expect(engelskDel).toContain('<p hidden><strong>Trip from Feltlogg:</strong>');
    expect(engelskDel).toContain('data-vipps-copy="99439149">Copy Vipps no.</button>');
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

  it('brukar Stadfest/Bekreft AO-konto og Lat att/Lukk nede til høgre (venstre i venstremodus) i arbeidsliste-dialogen og help.html', () => {
    const indexHtml = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf-8');
    const arterHtml = fs.readFileSync(path.join(ROOT, 'public/arter.html'), 'utf-8');
    const pageCss = fs.readFileSync(path.join(ROOT, 'public/css/7-page-specific.css'), 'utf-8');
    for (const html of [indexHtml, arterHtml]) {
      expect(html).toContain('id="arbeidsliste-logg-inn" data-i18n="index.arbeidsliste.logg_inn"');
      expect(html).toContain('<div class="arbeidsliste-bunn">');
      expect(html).toContain('id="arbeidsliste-avbryt" data-i18n="common.close"');
      expect(html).not.toContain('id="arbeidsliste-avbryt" data-i18n="common.cancel"');
      expect(html).not.toContain('id="arbeidsliste-innstillinger"');
      expect(html).not.toContain('value="lukk" data-i18n="common.close"');
      const bunnMatch = html.match(/<div class="arbeidsliste-bunn">([\s\S]*?)<\/div>/);
      expect(bunnMatch).not.toBeNull();
      expect(bunnMatch[1]).toContain('id="arbeidsliste-ta-inn"');
      expect(bunnMatch[1]).toContain('id="arbeidsliste-avbryt"');
    }
    expect(pageCss).toContain('.arbeidsliste-bunn #arbeidsliste-avbryt {\n  margin-left: auto;\n}');
    expect(pageCss).toContain('body[data-hand="left"] .arbeidsliste-bunn {\n  flex-direction: row-reverse;\n}');
    expect(pageCss).toContain('body[data-hand="left"] .arbeidsliste-bunn #arbeidsliste-avbryt {\n  margin-left: 0;\n  margin-right: auto;\n}');
    expect(nbJs).toContain("'index.arbeidsliste.logg_inn': 'Bekreft AO-konto'");
    expect(nnJs).toContain("'index.arbeidsliste.logg_inn': 'Stadfest AO-konto'");
    expect(nbJs).toContain("'transfer.err_copy_fellestur_first_title': 'Aktiv fellestur'");
    expect(nnJs).toContain("'transfer.err_copy_fellestur_first_title': 'Aktiv fellestur'");
    expect(nnJs).toContain("'transfer.server_invalid_observation_fields': 'Observasjon {n} har felt som ikkje kan overførast.'");

    const { bokmalDel, nynorskDel } = splitHelpTemplates(helpHtml);
    expect(bokmalDel).toContain('<strong>Bekreft AO-konto</strong>');
    expect(nynorskDel).toContain('<strong>Stadfest AO-konto</strong>');
  });
});

describe('Støtt Kryss (Vipps) i om.html og help.html', () => {
  const omHtml = fs.readFileSync(path.join(ROOT, 'public/om.html'), 'utf-8');

  it('viser diskret Støtt Kryss-kort under Kreditering og kjeldekode i om.html utan Opna Kryss-knappar', () => {
    const kreditIdx = omHtml.indexOf('<h3>Kreditering og kjeldekode</h3>');
    const stottIdx = omHtml.indexOf('<h3 id="stott-kryss-heading">Støtt Kryss</h3>');

    expect(kreditIdx).toBeGreaterThan(-1);
    expect(stottIdx).toBeGreaterThan(kreditIdx);
    expect(omHtml).not.toContain('<a class="cta" href="/">Opna Kryss</a>');

    expect(omHtml).toContain('Kryss byggjer vidare på open kjeldekode (MIT-lisens) frå');
    expect(omHtml).toContain('https://github.com/kjetil-salo/enkel-ao');
    expect(omHtml).toContain('Kjetil Salomonsen');
    expect(omHtml).toContain('https://ao.efugl.no/');
    expect(omHtml).toContain('mailto:k@vikebo.com');

    const normalizedOm = omHtml.replace(/\s+/g, ' ');
    expect(normalizedOm).toContain(
      'Kryss er gratis og utan reklame. Viss du har glede av appen, kan du gjerne spandera ein kaffi til drift og vidareutvikling via Vipps: <strong>99439149</strong>.'
    );
    expect(omHtml).toContain('data-vipps-copy="99439149">Kopier Vipps-nr.</button>');
  });

  it('viser diskret Vipps-linje og kopier-knapp under Om appen i både bokmål og nynorsk i help.html', () => {
    const { bokmalDel, nynorskDel } = splitHelpTemplates(helpHtml);

    expect(bokmalDel).toContain('https://ao.efugl.no/');
    expect(bokmalDel).toContain('mailto:k@vikebo.com');
    expect(bokmalDel).toContain('Spander en kaffe via Vipps <strong>99439149</strong>');
    expect(bokmalDel).toContain('data-vipps-copy="99439149">Kopier Vipps-nr.</button>');
    expect(bokmalDel.indexOf('class="vipps-line"')).toBeGreaterThan(bokmalDel.indexOf('<h2>Om appen</h2>'));

    expect(nynorskDel).toContain('https://ao.efugl.no/');
    expect(nynorskDel).toContain('mailto:k@vikebo.com');
    expect(nynorskDel).toContain('Spander ein kaffi via Vipps <strong>99439149</strong>');
    expect(nynorskDel).toContain('data-vipps-copy="99439149">Kopier Vipps-nr.</button>');
    expect(nynorskDel.indexOf('class="vipps-line"')).toBeGreaterThan(nynorskDel.indexOf('<h2>Om appen</h2>'));

    const vilkarHtml = fs.readFileSync(path.join(ROOT, 'public/vilkar.html'), 'utf-8');
    const [vilkarNb, vilkarNn] = vilkarHtml.split('<template id="vilkar-nn">');
    expect(vilkarNb).toContain('https://ao.efugl.no/');
    expect(vilkarNb).toContain('mailto:k@vikebo.com');
    expect(vilkarNn).toContain('https://ao.efugl.no/');
    expect(vilkarNn).toContain('mailto:k@vikebo.com');
  });

  it('kopierer Vipps-nummeret 99439149 og viser «Kopiert!» ved klikk i help.html (både bokmål og nynorsk)', async () => {
    const written = [];
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text) => {
          written.push(text);
        },
      },
    });

    const scriptMatch = helpHtml.match(/<script>\s*(if \(typeof window\.__isNynorsk[\s\S]*?)<\/script>/);
    expect(scriptMatch).toBeTruthy();

    for (const cfg of [
      { lang: 'nb', isNn: false, expected: 'Kopiert!', title: 'Hjelp – Kryss' },
      { lang: 'nn', isNn: true, expected: 'Kopiert!', title: 'Hjelp – Kryss' },
      { lang: 'en', isNn: false, expected: 'Copied!', title: 'Help – Kryss' },
    ]) {
      document.documentElement.lang = cfg.lang;
      document.title = 'Hjelp – Kryss';
      window.__isNynorsk = () => cfg.isNn;
      const bodyMatch = helpHtml.match(/<body>([\s\S]*?)<script>\s*if \(typeof window\.__isNynorsk/);
      expect(bodyMatch).toBeTruthy();
      document.body.innerHTML = bodyMatch[1];

      const runInline = new Function(scriptMatch[1]);
      runInline();

      expect(document.title).toBe(cfg.title);
      const btn = document.querySelector('[data-vipps-copy="99439149"]');
      const status = btn?.parentElement?.querySelector('.vipps-copy-status');
      expect(btn).toBeTruthy();
      expect(status).toBeTruthy();

      btn.click();
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(written[written.length - 1]).toBe('99439149');
      expect(status.textContent).toBe(cfg.expected);
      expect(btn.classList.contains('is-copied')).toBe(true);
    }

    document.documentElement.lang = 'nb';
    delete window.__isNynorsk;
  });

  it('kopierer Vipps-nummeret 99439149 og viser «Kopiert!» ved klikk i om.html', async () => {
    const written = [];
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text) => {
          written.push(text);
        },
      },
    });

    const mainMatch = omHtml.match(/<main>([\s\S]*?)<\/main>/);
    const scriptMatch = omHtml.match(/<script type="module">([\s\S]*?)<\/script>/);
    expect(mainMatch).toBeTruthy();
    expect(scriptMatch).toBeTruthy();

    document.body.innerHTML = `<main>${mainMatch[1]}</main>`;
    const copyScript = scriptMatch[1].slice(scriptMatch[1].indexOf('async function kopierTekst'));
    const runCopy = new Function(copyScript);
    runCopy();

    const btn = document.getElementById('copy-vipps-btn');
    const status = btn?.parentElement?.querySelector('.vipps-copy-status');
    expect(btn).toBeTruthy();
    expect(status).toBeTruthy();

    btn.click();
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(written).toEqual(['99439149']);
    expect(status.textContent).toBe('Kopiert!');
    expect(btn.classList.contains('is-copied')).toBe(true);
  });

  it('legg ikkje telefonnummeret inn i README.md eller .github/FUNDING.yml', () => {
    const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf-8');
    expect(readme).not.toContain('99439149');
    const fundingPath = path.join(ROOT, '.github/FUNDING.yml');
    if (fs.existsSync(fundingPath)) {
      expect(fs.readFileSync(fundingPath, 'utf-8')).not.toContain('99439149');
    }
  });
});

describe('Fellestur-minimering i hjelp og stilsett', () => {
  it('fjernar «Prøv han/den gjerne», fjernar punkt 4, skjuler Feltlogg og dokumenterer pulserande Fellestur-knapp med artstal i både bokmål og nynorsk', () => {
    expect(helpHtml).not.toContain('Prøv den gjerne!');
    expect(helpHtml).not.toContain('Prøv han gjerne!');

    const { bokmalDel, nynorskDel } = splitHelpTemplates(helpHtml);
    expect(bokmalDel).not.toContain('Minimer varselet over kartet:');
    expect(bokmalDel).toContain('<p hidden><strong>Tur fra Feltlogg:</strong>');
    expect(bokmalDel).toContain('antall unike arter på turen');
    expect(bokmalDel).toContain('+ Eget funn til Lista di');
    expect(nynorskDel).not.toContain('Minimer varselet over kartet:');
    expect(nynorskDel).toContain('<p hidden><strong>Tur frå Feltlogg:</strong>');
    expect(nynorskDel).toContain('antal unike artar på turen');
    expect(nynorskDel).toContain('+ Eige funn til Lista di');
  });

  it('gir talmerket for antal funn på minimert FT-knapp raud bakgrunn', () => {
    const feltCss = fs.readFileSync(path.join(ROOT, 'public/css/8-felt-layout.css'), 'utf-8');
    const match = feltCss.match(/\.fellestur-mini-count\s*\{([^}]*)\}/);
    expect(match).not.toBeNull();
    expect(match[1]).toContain('background: #dc2626;');
    expect(match[1]).toContain('color: #ffffff;');
  });
});

describe('Snarvegar til hjelpeemne i help.html', () => {
  it('brukar replaceState i staden for historikksteg ved klikk på snarvegar (både bokmål og nynorsk)', () => {
    const scriptMatch = helpHtml.match(/<script>\s*(if \(typeof window\.__isNynorsk[\s\S]*?)<\/script>/);
    const bodyMatch = helpHtml.match(/<body>([\s\S]*?)<script>\s*if \(typeof window\.__isNynorsk/);
    expect(scriptMatch).toBeTruthy();
    expect(bodyMatch).toBeTruthy();

    const origReplace = window.history.replaceState;
    const origPush = window.history.pushState;

    try {
      for (const cfg of [
        { lang: 'nb', isNn: false },
        { lang: 'nn', isNn: true },
        { lang: 'en', isNn: false },
      ]) {
        const replaced = [];
        const pushed = [];
        window.history.replaceState = (_state, _title, url) => {
          replaced.push(url);
        };
        window.history.pushState = (_state, _title, url) => {
          pushed.push(url);
        };

        document.documentElement.lang = cfg.lang;
        window.__isNynorsk = () => cfg.isNn;
        document.body.innerHTML = bodyMatch[1];

        const runInline = new Function(scriptMatch[1]);
        runInline();

        const tocLink = document.querySelector('.toc-list a[href="#kart"]');
        const kartHeading = document.getElementById('kart');
        const inlineLink = document.querySelector('.card a[href="#offline-omrade"]');
        const offlineHeading = document.getElementById('offline-omrade');
        const backLink = document.querySelector('a.back-link');

        expect(tocLink).toBeTruthy();
        expect(kartHeading).toBeTruthy();
        expect(inlineLink).toBeTruthy();
        expect(offlineHeading).toBeTruthy();
        expect(backLink).toBeTruthy();

        let kartScrolled = 0;
        let offlineScrolled = 0;
        kartHeading.scrollIntoView = () => {
          kartScrolled += 1;
        };
        offlineHeading.scrollIntoView = () => {
          offlineScrolled += 1;
        };

        const ev1 = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
        tocLink.dispatchEvent(ev1);
        expect(ev1.defaultPrevented).toBe(true);
        expect(kartScrolled).toBe(1);

        const ev2 = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
        inlineLink.dispatchEvent(ev2);
        expect(ev2.defaultPrevented).toBe(true);
        expect(offlineScrolled).toBe(1);

        expect(replaced).toEqual(['#kart', '#offline-omrade']);
        expect(pushed).toEqual([]);

        const evBack = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
        backLink.dispatchEvent(evBack);
        expect(evBack.defaultPrevented).toBe(false);
      }
    } finally {
      window.history.replaceState = origReplace;
      window.history.pushState = origPush;
      document.documentElement.lang = 'nb';
      delete window.__isNynorsk;
    }
  });
});



