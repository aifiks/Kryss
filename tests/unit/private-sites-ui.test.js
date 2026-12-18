import { describe, it, expect } from 'vitest';
import {
  erGyldigLokalitetKoordinat,
  filtrerPrivateLokalitetar,
  formaterLokalitetKoordinatar,
  byggFullskjermKartUrl,
  byggAoLokalitetLenke,
  byggReturUrlMedSiteId,
  hentLokalitetPolygonLatLng,
} from '../../public/js/private-sites-ui.js';

describe('private-sites-ui', () => {
  const sampleSites = [
    { id: 3, name: 'Storavatnet', municipality: 'Bømlo', lat: 59.796235, lon: 5.174494, acc: 100 },
    { id: 1, name: 'Agasøstervegen', municipality: 'Bømlo', lat: 59.81, lon: 5.2 },
    { id: 2, name: 'Barmane', municipality: 'Stord', lat: 59.78, lon: 5.45, acc: 50 },
    { id: 4, name: 'Kyrkjeneset', municipality: 'Bømlo', lat: 59.795, lon: 5.175, acc: 25 },
  ];

  it('validerer gyldige og ugyldige koordinatar', () => {
    expect(erGyldigLokalitetKoordinat({ lat: 59.79, lon: 5.17 })).toBe(true);
    expect(erGyldigLokalitetKoordinat({ lat: '59.79', lon: '5.17' })).toBe(true);
    expect(erGyldigLokalitetKoordinat({ lat: null, lon: 5.17 })).toBe(false);
    expect(erGyldigLokalitetKoordinat({ lat: 95, lon: 5.17 })).toBe(false);
    expect(erGyldigLokalitetKoordinat({ lat: 59.79, lon: NaN })).toBe(false);
  });

  it('filtrerer og sorterer lokalitetar på namn og kommune utan omsyn til store/små bokstavar', () => {
    const alle = filtrerPrivateLokalitetar(sampleSites, '');
    expect(alle.map((s) => s.name)).toEqual(['Agasøstervegen', 'Barmane', 'Kyrkjeneset', 'Storavatnet']);

    const treffNavn = filtrerPrivateLokalitetar(sampleSites, 'KYRK');
    expect(treffNavn.map((s) => s.name)).toEqual(['Kyrkjeneset']);

    const treffKommune = filtrerPrivateLokalitetar(sampleSites, 'stord');
    expect(treffKommune.map((s) => s.name)).toEqual(['Barmane']);

    expect(filtrerPrivateLokalitetar(sampleSites, 'finnsikkje')).toEqual([]);
    expect(filtrerPrivateLokalitetar(null, 'a')).toEqual([]);
  });

  it('formaterer WGS84-koordinatar med og utan nøyaktigheit', () => {
    expect(formaterLokalitetKoordinatar(59.796235, 5.174494, 100)).toBe('N59,796235, Ø5,174494 (±100 m)');
    expect(formaterLokalitetKoordinatar(59.796235, 5.174494, null)).toBe('N59,796235, Ø5,174494');
    expect(formaterLokalitetKoordinatar(59.796235, 5.174494, 0)).toBe('N59,796235, Ø5,174494');
    expect(formaterLokalitetKoordinatar('ugyldig', 5)).toBe('');
  });

  it('byggjer intern lenkje til fullskjermkart i privat modus', () => {
    const url = byggFullskjermKartUrl(sampleSites[3]);
    expect(url).toContain('/map.html?');
    expect(url).toContain('mode=private');
    expect(url).toContain('returnTo=%2Fartsobservasjoner.html');
    expect(url).toContain('focusSiteId=4');
    expect(url).toContain('lat=59.795000');
    expect(url).toContain('lon=5.175000');
    expect(url).toContain('zoom=15');

    expect(byggFullskjermKartUrl(null)).toBe('/map.html?mode=private&returnTo=%2Fartsobservasjoner.html');
  });

  it('vel rett AO2/AO3-lenkje', () => {
    expect(byggAoLokalitetLenke({ id: 1 })).toBe('https://www.artsobservasjoner.no/Site/MySites');
    expect(byggAoLokalitetLenke({ id: 1, fraAo3: true })).toBe('https://mobil.artsobservasjoner.no/my-sites');
  });

  it('konverterer polygon frå [lon, lat] til [lat, lon] for Leaflet', () => {
    const poly = hentLokalitetPolygonLatLng({
      polygonCoordinates: [
        [5.1, 59.7],
        [5.2, 59.7],
        [5.2, 59.8],
      ],
    });
    expect(poly).toEqual([
      [59.7, 5.1],
      [59.7, 5.2],
      [59.8, 5.2],
    ]);
    expect(hentLokalitetPolygonLatLng({ raw: { polygonCoordinates: [[5.1, 59.7], [5.2, 59.7]] } })).toEqual([]);
  });

  it('legg til siteId ved retur frå fullskjermkart til artsobservasjoner.html', () => {
    expect(byggReturUrlMedSiteId('/artsobservasjoner.html', 977924)).toBe('/artsobservasjoner.html?siteId=977924');
    expect(byggReturUrlMedSiteId('/artsobservasjoner.html#ao-sites', '3681451')).toBe('/artsobservasjoner.html?siteId=3681451#ao-sites');
    expect(byggReturUrlMedSiteId('/', 977924)).toBe('/');
    expect(byggReturUrlMedSiteId('/artsobservasjoner.html', null)).toBe('/artsobservasjoner.html');
    expect(byggReturUrlMedSiteId('https://evil.example/artsobservasjoner.html', 977924)).toBe('/');
  });
});
