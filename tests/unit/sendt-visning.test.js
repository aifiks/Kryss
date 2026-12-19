import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  finnFunnVarselDetalj,
  finnFunnVarselMerke,
  lagVarselIkonHtml,
  lagVarselBoksHtml,
  byggDagsbildeGalleriListe,
  nesteGalleriIndeks,
} from '../../public/js/sendt-visning.js';
import { setHordalandRulesForTest } from '../../public/js/hordaland-rules.js';
import { setCachedRarity } from '../../public/js/rarity.js';

describe('sendt-visning: blå i og gul trekant på Tidlegare sende', () => {
  beforeEach(() => {
    localStorage.clear();
    setHordalandRulesForTest(null);
  });

  it('gir gul trekant ved AO triggeredRules (utanom rein skjerming)', () => {
    const badge = finnFunnVarselMerke({
      taxonId: 4600,
      taxonName: 'kjøttmeis',
      triggeredRules: 'Krev LRSK-dokumentasjon',
    });
    expect(badge).toEqual({ level: 'rare', label: 'Krev LRSK-dokumentasjon' });
    const html = lagVarselIkonHtml(badge);
    expect(html).toContain('funn-varsel-merke is-rare');
    expect(html).toContain('#facc15');
  });

  it('gir blå i eller gul trekant frå lokal AO-rarity-cache', () => {
    setCachedRarity(
      4600,
      123,
      '2026-05-17',
      'Askøy,Vestland',
      null,
      { Header: 'Sparsam i området', Body: 'Noter detaljar' },
    );
    const badge = finnFunnVarselMerke({
      taxonId: 4600,
      siteId: 123,
      date: '2026-05-17',
    });
    expect(badge).toEqual({ level: 'scarce', label: 'Sparsam i området' });
    const html = lagVarselIkonHtml(badge);
    expect(html).toContain('funn-varsel-merke is-scarce');
    expect(html).toContain('#0284c7');
  });

  it('gir blå i og gul trekant frå Hordaland-reglar når kommune/fylke er i Hordaland', () => {
    setHordalandRulesForTest({
      '9901': {
        sci: 'Phylloscopus inornatus',
        rules: [{ state: 'Sjeldan', warning: '30', evidence: 'Beskrivelse', committee: 'LRSK' }],
      },
      '9902': {
        sci: 'Regulus ignicapilla',
        rules: [{ state: 'Sparsam', warning: '20' }],
      },
      '9903': {
        sci: 'Parus major',
        rules: [{ state: 'Vanlig' }],
      },
    });

    expect(finnFunnVarselMerke({
      taxonId: 9901,
      municipality: 'Askøy',
      county: 'Vestland',
      date: '2026-10-05',
      speciesGroupId: 8,
    })?.level).toBe('rare');

    expect(finnFunnVarselMerke({
      taxonId: 9902,
      municipality: 'Askøy',
      county: 'Vestland',
      date: '2026-10-05',
      speciesGroupId: 8,
    })?.level).toBe('scarce');

    // «Vanlig» i Hordaland skal ikkje få ikon sjølv om antallFunn er lågt
    expect(finnFunnVarselMerke({
      taxonId: 9903,
      municipality: 'Askøy',
      county: 'Vestland',
      date: '2026-10-05',
      speciesGroupId: 8,
      antallFunn: 5,
    })).toBeNull();
  });

  it('fell tilbake til nasjonal sjeldanheitsgruppe på fugl når antallFunn finst', () => {
    expect(finnFunnVarselMerke({ taxonId: 1, antallFunn: 20 }, { isNynorsk: true })).toEqual({
      level: 'rare',
      label: 'Sjeldan art',
    });
    expect(finnFunnVarselMerke({ taxonId: 2, antallFunn: 120 }, { isNynorsk: false })).toEqual({
      level: 'scarce',
      label: 'Sparsom art',
    });
    expect(finnFunnVarselMerke({ taxonId: 3, antallFunn: 50000 })).toBeNull();
  });

  it('tek vare på full varseltekst (header og body) frå cache, triggeredRules og Hordaland-reglar', () => {
    setCachedRarity(
      4600,
      123,
      '2026-05-17',
      'Askøy,Vestland',
      { Header: 'Sjeldan i området', Body: 'Legg ved foto og skildring til LRSK.' },
      null,
    );
    const fraCache = finnFunnVarselDetalj({
      taxonId: 4600,
      siteId: 123,
      date: '2026-05-17',
    });
    expect(fraCache).toEqual({
      level: 'rare',
      label: 'Sjeldan i området',
      header: 'Sjeldan i området',
      body: 'Legg ved foto og skildring til LRSK.',
    });

    const medTriggered = finnFunnVarselDetalj({
      taxonId: 4600,
      siteId: 123,
      date: '2026-05-17',
      triggeredRules: 'Varsel',
    });
    expect(medTriggered?.header).toBe('Sjeldan i området');
    expect(medTriggered?.body).toBe('Legg ved foto og skildring til LRSK.');

    setHordalandRulesForTest({
      '9901': {
        sci: 'Phylloscopus inornatus',
        rules: [{ state: 'Sjeldan', warning: '30', evidence: 'Beskrivelse', committee: 'LRSK' }],
      },
    });
    const hord = finnFunnVarselDetalj({
      taxonId: 9901,
      municipality: 'Askøy',
      county: 'Vestland',
      date: '2026-10-05',
      speciesGroupId: 8,
    });
    expect(hord?.level).toBe('rare');
    expect(hord?.header).toBe('Sjeldan (LRSK · Beskrivelse)');
    expect(hord?.body).toContain('Komité: LRSK');
    expect(hord?.body).toContain('Krav: Beskrivelse');
  });

  it('lagar trykkbar knapp og XSS-trygg utfellbar varselboks', () => {
    const detalj = {
      level: 'scarce',
      label: 'Sparsam',
      header: 'Sparsam <art>',
      body: 'Noter alder & kjønn',
    };
    const ikonHtml = lagVarselIkonHtml(detalj, { panelId: 'funn-varsel-42' });
    expect(ikonHtml).toContain('<button type="button"');
    expect(ikonHtml).toContain('data-varsel-toggle');
    expect(ikonHtml).toContain('aria-expanded="false"');
    expect(ikonHtml).toContain('aria-controls="funn-varsel-42"');

    const boksHtml = lagVarselBoksHtml(detalj, { panelId: 'funn-varsel-42' });
    expect(boksHtml).toContain('id="funn-varsel-42"');
    expect(boksHtml).toContain('funn-varsel-boks is-scarce');
    expect(boksHtml).toContain('hidden');
    expect(boksHtml).toContain('Sparsam &lt;art&gt;');
    expect(boksHtml).toContain('Noter alder &amp; kjønn');
  });
});

describe('sendt-visning: dagsbiletgalleri og kalender i sendt.html', () => {
  it('koblar bilete med funndata og filtrerer utrygge URL-ar', () => {
    const funn = [
      { sightingId: 501, taxonName: 'kjøttmeis', siteName: 'Herdla', time: '09:30', date: '2026-05-17', url: 'https://mobil.artsobservasjoner.no/sighting/501' },
    ];
    const bilder = byggDagsbildeGalleriListe([
      { id: 9001, sightingId: 501, thumbUrl: 'https://ao.test/t1.jpg', fullUrl: 'https://ao.test/f1.jpg', caption: 'Hann' },
      { id: 9002, sightingId: 501, thumbUrl: 'javascript:alert(1)', fullUrl: 'http://insecure.test/x.jpg' },
    ], funn);
    expect(bilder).toHaveLength(1);
    expect(bilder[0].speciesName).toBe('kjøttmeis');
    expect(bilder[0].siteName).toBe('Herdla');
    expect(bilder[0].caption).toBe('Hann');
    expect(bilder[0].url).toBe('https://mobil.artsobservasjoner.no/sighting/501');
  });

  it('rundar galleriindeks trygt i begge retningar', () => {
    expect(nesteGalleriIndeks(0, -1, 3)).toBe(2);
    expect(nesteGalleriIndeks(2, 1, 3)).toBe(0);
    expect(nesteGalleriIndeks(1, 1, 3)).toBe(2);
    expect(nesteGalleriIndeks(0, 1, 0)).toBe(0);
  });

  it('sendt.html har datoveljar på same rad med overskrift, dagsbiletseksjon og gallerimodal', () => {
    const html = readFileSync(resolve(__dirname, '../../public/sendt.html'), 'utf8');
    expect(html).toContain('class="ao-periode-rad"');
    expect(html).toContain('class="ao-dato-etikett"');
    expect(html).toContain('id="ao-dato"');
    expect(html).toContain('id="ao-dagsbilder"');
    expect(html).toContain('id="galleri-modal"');
    expect(html).toContain('id="gm-galleri-spor"');
    expect(html).toContain('id="gm-galleri-bilde-forrige"');
    expect(html).toContain('id="gm-galleri-bilde-neste"');
    expect(html).toContain('.galleri-spor.glid');
    expect(html).toContain('data-varsel-toggle');
    expect(html).toContain('funn-varsel-boks');
    expect(html).toContain('/api/ao-sighting-media');
  });
});
