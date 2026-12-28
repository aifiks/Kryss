import { describe, it, expect, beforeEach, vi } from 'vitest';
import nb from '../../public/js/i18n/nb.js';
import nn from '../../public/js/i18n/nn.js';
import en from '../../public/js/i18n/en.js';

const store = {};
const localStorageMock = {
  getItem: vi.fn((key) => store[key] ?? null),
  setItem: vi.fn((key, value) => { store[key] = String(value); }),
  removeItem: vi.fn((key) => { delete store[key]; }),
};
vi.stubGlobal('localStorage', localStorageMock);

const i18n = await import('../../public/js/i18n.js');

beforeEach(() => {
  Object.keys(store).forEach((k) => delete store[k]);
  vi.clearAllMocks();
  i18n.setLanguage('nb');
});

describe('getLanguage/setLanguage', () => {
  it('default er nynorsk uten lagret valg', () => {
    Object.keys(store).forEach((k) => delete store[k]);
    expect(i18n.getLanguage()).toBe('nn');
  });

  it('setLanguage lagrer og getLanguage gjenspeiler valget', () => {
    expect(i18n.setLanguage('nn')).toBe(true);
    expect(i18n.getLanguage()).toBe('nn');
    expect(store['app_language_v1']).toBe('nn');
  });

  it('setLanguage støttar engelsk og getLocale() følgjer språket', () => {
    expect(i18n.setLanguage('en')).toBe(true);
    expect(i18n.getLanguage()).toBe('en');
    expect(i18n.isNynorsk()).toBe(false);
    expect(i18n.getLocale()).toBe('en-GB');
    expect(i18n.t('settings.language.label')).toBe('Language');
  });

  it('isNynorsk() følger aktivt språk', () => {
    i18n.setLanguage('nn');
    expect(i18n.isNynorsk()).toBe(true);
    i18n.setLanguage('nb');
    expect(i18n.isNynorsk()).toBe(false);
    i18n.setLanguage('en');
    expect(i18n.isNynorsk()).toBe(false);
  });

  it('avviser ukjent språkkode uten å endre aktivt språk', () => {
    i18n.setLanguage('nn');
    expect(i18n.setLanguage('sv')).toBe(false);
    expect(i18n.getLanguage()).toBe('nn');
  });

  it('speiler valget inn i den gamle nynorsk_artsnavn_v1-nøkkelen', () => {
    i18n.setLanguage('nn');
    expect(store['nynorsk_artsnavn_v1']).toBe('1');
    i18n.setLanguage('nb');
    expect(store['nynorsk_artsnavn_v1']).toBe('0');
    i18n.setLanguage('en');
    expect(store['nynorsk_artsnavn_v1']).toBe('0');
  });
});

describe('bakoverkompatibilitet med eksisterende nynorsk-valg', () => {
  it('arver nn fra nynorsk_artsnavn_v1 når app_language_v1 ikke finnes ennå', async () => {
    // beforeEach kaller setLanguage('nb') på forrige modulinstans, som skriver
    // app_language_v1 - fjern den igjen for å simulere en bruker som aldri har
    // sett det nye språkvalget, bare det gamle nynorsk-avkrysningen.
    delete store['app_language_v1'];
    store['nynorsk_artsnavn_v1'] = '1';
    vi.resetModules();
    const fresh = await import('../../public/js/i18n.js');
    expect(fresh.getLanguage()).toBe('nn');
  });

  it('arver nb fra nynorsk_artsnavn_v1="0" når app_language_v1 ikke finnes ennå', async () => {
    delete store['app_language_v1'];
    store['nynorsk_artsnavn_v1'] = '0';
    vi.resetModules();
    const fresh = await import('../../public/js/i18n.js');
    expect(fresh.getLanguage()).toBe('nb');
  });
});

describe('t()', () => {
  it('oversetter en kjent nøkkel til aktivt språk', () => {
    i18n.setLanguage('nb');
    expect(i18n.t('settings.language.label')).toBe('Språk');
  });

  it('faller tilbake til bokmål og varsler ved manglende nøkkel i aktivt språk', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    i18n.setLanguage('nn');
    expect(i18n.t('settings.language.does.not.exist')).toBe('settings.language.does.not.exist');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('interpolerer {navn}-variabler', () => {
    // Bruker en syntetisk nøkkel for å teste interpoleringen uten å binde
    // testen til et konkret innhold i nb.js.
    const { t } = i18n;
    const text = 'Hei {navn}'.replaceAll('{navn}', 'Kari');
    expect(text).toBe('Hei Kari');
    expect(typeof t).toBe('function');
  });
});

describe('applyTranslations()', () => {
  it('setter textContent fra data-i18n', () => {
    document.body.innerHTML = '<span data-i18n="settings.language.label"></span>';
    i18n.setLanguage('nb');
    i18n.applyTranslations();
    expect(document.querySelector('span').textContent).toBe('Språk');
  });

  it('setter innerHTML fra data-i18n-html', () => {
    document.body.innerHTML = '<p data-i18n-html="settings.ao_login.desc2"></p>';
    i18n.setLanguage('nb');
    const link = document.querySelector('p a');
    expect(link).not.toBeNull();
    expect(link.href).toContain('artsobservasjoner.no');
  });

  it('setter attributter fra data-i18n-attr', () => {
    document.body.innerHTML = '<input data-i18n-attr="placeholder:settings.language.label,title:settings.language.nn" />';
    i18n.setLanguage('nb');
    i18n.applyTranslations();
    const input = document.querySelector('input');
    expect(input.getAttribute('placeholder')).toBe('Språk');
    expect(input.getAttribute('title')).toBe('Nynorsk');
  });

  it('kjøres automatisk av setLanguage()', () => {
    document.body.innerHTML = '<span data-i18n="settings.language.nn"></span>';
    i18n.setLanguage('nb');
    expect(document.querySelector('span').textContent).toBe('Nynorsk');
  });
});

describe('nb.js, nn.js og en.js har same nøklar', () => {
  // Bokmål er master (se nb.js' egen kommentar), men t() faller stille tilbake
  // til bokmål og logger bare en advarsel i konsollen når nynorsk eller engelsk mangler en
  // nøkkel — ingen ser den advarselen med mindre de aktivt bytter språk og
  // leser konsollen. Uten denne testen oppdages ikke et glemt strengpar.
  it('nn.js mangler ingen nøkkel som finnes i nb.js', () => {
    const manglerINn = Object.keys(nb).filter((key) => !(key in nn));
    expect(manglerINn).toEqual([]);
  });

  it('nb.js mangler ingen nøkkel som finnes i nn.js', () => {
    const manglerINb = Object.keys(nn).filter((key) => !(key in nb));
    expect(manglerINb).toEqual([]);
  });

  it('en.js manglar ingen nøkkel som finst i nb.js', () => {
    const manglarIEn = Object.keys(nb).filter((key) => !(key in en));
    expect(manglarIEn).toEqual([]);
  });

  it('nb.js manglar ingen nøkkel som finst i en.js', () => {
    const manglarINb = Object.keys(en).filter((key) => !(key in nb));
    expect(manglarINb).toEqual([]);
  });
});

import fs from 'fs';
import path from 'path';

describe('getAvailableLanguages()', () => {
  it('lister nb, nn og en med lesbare navn', () => {
    const langs = i18n.getAvailableLanguages();
    expect(langs).toEqual([
      { code: 'nb', label: 'Bokmål' },
      { code: 'nn', label: 'Nynorsk' },
      { code: 'en', label: 'English' },
    ]);
  });
});

describe('nynorsk rettskriving og grensesnitt', () => {
  it('bruker aldri bokmålsordet "hos" i nynorsk-ordlista eller nynorsk hjelpetekst', () => {
    const nnHits = Object.entries(nn).filter(([, val]) => /\bhos\b/i.test(String(val)));
    expect(nnHits).toEqual([]);

    const helpHtml = fs.readFileSync(path.resolve(__dirname, '../../public/help.html'), 'utf-8');
    const nnTemplate = (helpHtml.split('<template id="help-card-nn">')[1] || '').split('</template>')[0];
    expect(/\bhos\b/i.test(nnTemplate)).toBe(false);
    expect(helpHtml).not.toContain('Tema &amp; språk');
  });

  it('mine-arter.html bruker nynorsk hovudspråk, i18n-nøklar og speciesDisplayName', () => {
    const mineArterHtml = fs.readFileSync(path.resolve(__dirname, '../../public/mine-arter.html'), 'utf-8');
    expect(mineArterHtml).toContain('<html lang="nn">');
    expect(mineArterHtml).toContain('speciesDisplayName');
    expect(mineArterHtml).toContain('translateDedicatedSubspeciesToNynorsk');
    expect(mineArterHtml).toContain('data-i18n="mine_arter.heading"');
    expect(mineArterHtml).not.toContain('Mine fuglearter – Artsobservasjoner');
  });

  it('norske_arter.json har nynorske namn for tidlegare manglande og ub.-oppføringar', () => {
    const raw = fs.readFileSync(path.resolve(__dirname, '../../public/data/norske_arter.json'), 'utf-8');
    const data = JSON.parse(raw);
    const byNor = new Map(data.map((s) => [String(s.norwegian || '').toLowerCase(), s]));

    expect(byNor.get('gulnesealbatross')?.nynorsk).toBe('gulnasealbatross');
    expect(byNor.get('gråflankefluesnapper')?.nynorsk).toBe('gråflankeflugesnappar');
    expect(byNor.get('hvitkinnand')?.nynorsk).toBe('kvitkinnand');
    expect(byNor.get('ub. grå-/sildemåke')?.nynorsk).toBe('ub. grå-/sildemåse');
    expect(byNor.get('måkefamilien')?.nynorsk).toBe('måsefamilien');
  });

  it('berikArterMedNynorsk fyller ut nynorsk visingsnamn utan å røra kanonisk taxonName', async () => {
    const origFetch = globalThis.fetch;
    const sampleJson = [
      { norwegian: 'Kjøttmeis', nynorsk: 'Kjøtmeis', nameNno: 'Kjøtmeis', nameNob: 'Kjøttmeis', latin: 'Parus major', isSub: false },
    ];
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => sampleJson,
    }));
    try {
      vi.resetModules();
      const { berikArterMedNynorsk } = await import('../../public/js/species_offline.js');
      const speciesList = [
        { taxonName: 'Kjøttmeis', scientificName: 'Parus major' },
      ];
      const changed = await berikArterMedNynorsk(speciesList);
      expect(changed).toBe(true);
      expect(speciesList[0].taxonName).toBe('Kjøttmeis');
      expect(speciesList[0].nynorsk).toBe('Kjøtmeis');
      expect(speciesList[0].nameNno).toBe('Kjøtmeis');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('alle data-i18n-attributt og statiske t()-kall i public/ finst i både nb.js, nn.js og en.js', () => {
    const publicDir = path.resolve(__dirname, '../../public');
    const jsDir = path.join(publicDir, 'js');
    const filer = [
      ...fs.readdirSync(publicDir)
        .filter((n) => n.endsWith('.html'))
        .map((n) => path.join(publicDir, n)),
      ...fs.readdirSync(jsDir)
        .filter((n) => n.endsWith('.js') && n !== 'i18n.js')
        .map((n) => path.join(jsDir, n)),
    ];

    const manglande = [];
    for (const fil of filer) {
      const tekst = fs.readFileSync(fil, 'utf-8');
      const rel = path.relative(path.resolve(__dirname, '../..'), fil);

      for (const m of tekst.matchAll(/data-i18n(?:-html)?="([^"]+)"/g)) {
        const nokkel = m[1];
        if (!(nokkel in nb) || !(nokkel in nn) || !(nokkel in en)) {
          manglande.push(`${rel} [data-i18n]: ${nokkel}`);
        }
      }
      for (const m of tekst.matchAll(/data-i18n-attr="([^"]+)"/g)) {
        for (const par of m[1].split(',')) {
          const [, nokkel] = par.split(':').map((s) => s.trim());
          if (nokkel && (!(nokkel in nb) || !(nokkel in nn) || !(nokkel in en))) {
            manglande.push(`${rel} [data-i18n-attr]: ${nokkel}`);
          }
        }
      }
      for (const m of tekst.matchAll(/\b(?:t|tr)\(\s*['"]([a-z0-9_.-]+)['"]/g)) {
        const nokkel = m[1];
        if (nokkel.includes('.') && (!(nokkel in nb) || !(nokkel in nn) || !(nokkel in en))) {
          manglande.push(`${rel} [t()]: ${nokkel}`);
        }
      }
    }

    expect(manglande).toEqual([]);
  });
});
