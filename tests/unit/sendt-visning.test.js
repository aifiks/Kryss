import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  finnFunnVarselDetalj,
  finnFunnVarselMerke,
  lagVarselIkonHtml,
  lagVarselBoksHtml,
  byggDagsbildeGalleriListe,
  GALLERI_SYNLEG_KEY,
  lesGalleriSynleg,
  lagreGalleriSynleg,
  finnFunnMedBildeIder,
  byggGalleriKontekst,
  nesteGalleriIndeks,
  GALLERI_MIN_ZOOM,
  GALLERI_MAKS_ZOOM,
  GALLERI_DOBBELTTRYKK_ZOOM,
  klemGalleriTransform,
  beregnZoomRundtPunkt,
  beregnKnipeTransform,
  formaterZoomFaktor,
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

    // Pilfink (4400): Vanlig på Bømlo, Sparsom i Bergen — skal ikkje gi blå i på Bømlo
    // eller når kommune manglar i Hordaland
    setHordalandRulesForTest({
      '4400': {
        name: 'pilfink',
        sci: 'Passer montanus',
        rules: [
          { state: 'Sparsom(t)', warning: '20', area: 'Hordaland, Askøy, Bergen, Stord' },
          { state: 'Vanlig', area: 'Bømlo, Etne' },
        ],
      },
    });
    expect(finnFunnVarselMerke({
      taxonId: 4400,
      municipality: 'Bømlo',
      county: 'Vestland',
      date: '2026-12-22',
      speciesGroupId: 8,
      antallFunn: 237855,
    })).toBeNull();
    expect(finnFunnVarselMerke({
      taxonId: 4400,
      municipality: '',
      county: 'Hordaland',
      date: '2026-12-22',
      speciesGroupId: 8,
      antallFunn: 237855,
    })).toBeNull();
    expect(finnFunnVarselMerke({
      taxonId: 4400,
      municipality: 'Bergen',
      county: 'Vestland',
      date: '2026-12-22',
      speciesGroupId: 8,
      antallFunn: 237855,
    })?.level).toBe('scarce');

    // Fersk negativ AO-cache (ingen warning/info) skal overstyra statiske Hordaland-reglar
    setCachedRarity(4400, 777, '2026-12-22', null, null, null);
    expect(finnFunnVarselMerke({
      taxonId: 4400,
      siteId: 777,
      municipality: 'Bergen',
      county: 'Vestland',
      date: '2026-12-22',
      speciesGroupId: 8,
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

  it('lagrar og les brukarvalet for hakeboksen «Vis galleri» (standard: på)', () => {
    localStorage.clear();
    expect(lesGalleriSynleg()).toBe(true);
    lagreGalleriSynleg(false);
    expect(localStorage.getItem(GALLERI_SYNLEG_KEY)).toBe('0');
    expect(lesGalleriSynleg()).toBe(false);
    lagreGalleriSynleg(true);
    expect(localStorage.getItem(GALLERI_SYNLEG_KEY)).toBe('1');
    expect(lesGalleriSynleg()).toBe(true);
    const trasigStorage = {
      getItem() { throw new Error('blocked'); },
      setItem() { throw new Error('blocked'); },
    };
    expect(lesGalleriSynleg(trasigStorage)).toBe(true);
    expect(() => lagreGalleriSynleg(false, trasigStorage)).not.toThrow();
  });

  it('plukkar ut unike funn-ID-ar med bilete og byggjer gallerikontekst for både dato og periode', () => {
    expect(finnFunnMedBildeIder([
      { sightingId: 10, hasImage: false },
      { sightingId: 11, hasImage: true },
      { sightingId: 11, hasImage: true },
      { sightingId: null, hasImage: true },
      { sightingId: 12, hasImage: true },
    ])).toEqual([11, 12]);

    expect(byggGalleriKontekst({ valgtDato: '2026-05-17', dager: 7 })).toEqual({
      dato: '2026-05-17',
      dager: null,
    });
    expect(byggGalleriKontekst({ valgtDato: '', dager: '2' })).toEqual({
      dato: null,
      dager: 2,
    });
    expect(byggGalleriKontekst({ valgtDato: 'ugyldig', dager: null })).toEqual({
      dato: null,
      dager: 14,
    });
  });

  it('sendt.html har datoveljar på same rad med overskrift, gallerihakeboks, bileteseksjon og gallerimodal', () => {
    const html = readFileSync(resolve(__dirname, '../../public/sendt.html'), 'utf8');
    expect(html).toContain('class="ao-periode-rad"');
    expect(html).toContain('class="ao-dato-etikett"');
    expect(html).toContain('id="ao-dato"');
    expect(html).toContain('id="ao-vis-galleri"');
    expect(html).toContain('data-i18n="sendt.show_gallery"');
    expect(html).toContain('id="ao-dagsbilder"');
    expect(html).toContain('id="galleri-modal"');
    expect(html).toContain('id="gm-galleri-spor"');
    expect(html).toContain('id="gm-galleri-bilde-forrige"');
    expect(html).toContain('id="gm-galleri-bilde-neste"');
    expect(html).toContain('.galleri-spor.glid');
    expect(html).toContain('data-varsel-toggle');
    expect(html).toContain('funn-varsel-boks');
    expect(html).toContain('/api/ao-sighting-media');
    expect(html).toContain('id="gm-galleri-zoom-inn"');
    expect(html).toContain('id="gm-galleri-zoom-ut"');
    expect(html).toContain('id="gm-galleri-zoom-nullstill"');
    expect(html).toContain('touch-action: none');
    expect(html).toContain('beregnKnipeTransform');
    expect(html).toContain('gesturestart');
  });
});

describe('sendt-visning: knipezoom og panorering i dagsbiletgalleriet', () => {
  const maal = { rammeBredde: 400, rammeHoyde: 300, bildeBredde: 400, bildeHoyde: 250 };

  it('klemmar zoomfaktor mellom 1 og maks og nullstiller panorering ved 1x', () => {
    expect(klemGalleriTransform({ scale: 0.4, tx: 50, ty: -40 }, maal)).toEqual({
      scale: GALLERI_MIN_ZOOM,
      tx: 0,
      ty: 0,
    });
    const overMaks = klemGalleriTransform({ scale: 12, tx: 9999, ty: -9999 }, maal);
    expect(overMaks.scale).toBe(GALLERI_MAKS_ZOOM);
    // maksTx = (400*5 - 400)/2 = 800, maksTy = (250*5 - 300)/2 = 475
    expect(overMaks.tx).toBe(800);
    expect(overMaks.ty).toBe(-475);
  });

  it('hindrar vertikal panorering når zooma bilete framleis er lågast innanfor ramma', () => {
    // 250 * 1.1 = 275 <= 300 → maksTy = 0, medan 400 * 1.1 = 440 → maksTx = 20
    const res = klemGalleriTransform({ scale: 1.1, tx: 50, ty: 50 }, maal);
    expect(res.tx).toBeCloseTo(20, 5);
    expect(res.ty).toBe(0);
  });

  it('zoomar rundt fokuspunktet ved dobbelttrykk og nullstiller ved 1x', () => {
    const zooma = beregnZoomRundtPunkt(
      { scale: 1, tx: 0, ty: 0 },
      GALLERI_DOBBELTTRYKK_ZOOM,
      { x: 100, y: 0 },
      maal,
    );
    expect(zooma.scale).toBe(GALLERI_DOBBELTTRYKK_ZOOM);
    // Punktet x=100 i bilete blir ved 2.5x: tx = 100 - 100*2.5 = -150 (innanfor maksTx=300)
    expect(zooma.tx).toBeCloseTo(-150, 5);
    expect(zooma.ty).toBe(0);

    const tilbake = beregnZoomRundtPunkt(zooma, 1, { x: 100, y: 0 }, maal);
    expect(tilbake).toEqual({ scale: 1, tx: 0, ty: 0 });
  });

  it('reknar ut tofinger-knipezoom med samtidig forflytting av midtpunktet', () => {
    const res = beregnKnipeTransform(
      { scale: 1, tx: 0, ty: 0 },
      { x: 40, y: 20 },
      { x: 60, y: 10 },
      100,
      200,
      maal,
    );
    expect(res.scale).toBe(2);
    // tx1 = 60 - 40*2 = -20, ty1 = 10 - 20*2 = -30 (innanfor maksTx=200, maksTy=100)
    expect(res.tx).toBeCloseTo(-20, 5);
    expect(res.ty).toBeCloseTo(-30, 5);

    // Ugyldig startavstand skal ikkje gi NaN
    expect(beregnKnipeTransform({ scale: 2, tx: 10, ty: -10 }, { x: 0, y: 0 }, { x: 0, y: 0 }, 0, 100, maal))
      .toEqual({ scale: 2, tx: 10, ty: -10 });
  });

  it('formaterer zoomfaktor med norsk komma', () => {
    expect(formaterZoomFaktor(1)).toBe('1×');
    expect(formaterZoomFaktor(2)).toBe('2×');
    expect(formaterZoomFaktor(2.5)).toBe('2,5×');
    expect(formaterZoomFaktor(1.34)).toBe('1,3×');
  });
});

