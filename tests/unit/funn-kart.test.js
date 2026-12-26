import { describe, it, expect, beforeEach } from 'vitest';
import {
  samleFunnPerLokalitet,
  samleKjenteLokaliteterForFunnKart,
  formaterFunnDato,
  lagFunnSirkelStorrelse,
  byggFunnPopupDom,
  byggReturTilListeUrl,
} from '../../public/js/funn-kart.js';
import { getCachedBboxSites } from '../../public/js/api.js';

describe('funn-kart', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  describe('samleFunnPerLokalitet', () => {
    it('slår sammen observasjoner fra flere besøk på samme lokalitet til én sirkel', () => {
      const observations = [
        {
          id: '1',
          placeName: 'Rekkje, aust',
          placeId: '100',
          visitId: 'visit:id:100:1',
          species: { taxonName: 'kjøttmeis' },
          count: 1,
          timestamp: '2026-12-06T08:15:00',
          position: { lat: 59.75, lon: 5.18 },
        },
        {
          id: '2',
          placeName: 'Rekkje, aust',
          placeId: '100',
          visitId: 'visit:id:100:2',
          species: { taxonName: 'kråke' },
          count: 1,
          timestamp: '2026-12-06T10:30:00',
          position: { lat: 59.75, lon: 5.18 },
        },
        {
          id: '3',
          placeName: 'Rekkje, aust',
          placeId: '100',
          visitId: 'visit:id:100:2',
          species: { taxonName: 'stillits' },
          count: 1,
          timestamp: '2026-12-06T10:32:00',
          position: { lat: 59.75, lon: 5.18 },
        },
      ];

      const res = samleFunnPerLokalitet(observations, [
        { id: '100', name: 'Rekkje, aust', lat: 59.7512, lon: 5.1834 },
      ]);

      expect(res.punkter).toHaveLength(1);
      expect(res.manglerKoordinater).toHaveLength(0);
      expect(res.totalObservasjoner).toBe(3);

      const punkt = res.punkter[0];
      expect(punkt.placeName).toBe('Rekkje, aust');
      expect(punkt.antallObservasjoner).toBe(3);
      expect(punkt.lat).toBe(59.7512);
      expect(punkt.lon).toBe(5.1834);
      expect(punkt.datoer).toEqual(['2026-12-06']);
      expect(punkt.arter).toEqual([
        { navn: 'kjøttmeis', antall: 1, observasjoner: 1 },
        { navn: 'kråke', antall: 1, observasjoner: 1 },
        { navn: 'stillits', antall: 1, observasjoner: 1 },
      ]);
    });

    it('prioriterer koordinater fra kjent lokalitet (placeId) over gammel GPS-posisjon på observasjonen', () => {
      const observations = [
        {
          id: '1',
          placeName: 'Ny lokalitet',
          placeId: '200',
          species: { taxonName: 'Blåmeis' },
          count: 2,
          timestamp: '2026-12-06T09:00:00',
          // Gammel posisjon fra før brukeren flyttet funnet til ny lokalitet
          position: { lat: 59.10, lon: 5.10 },
        },
      ];

      const res = samleFunnPerLokalitet(observations, [
        { id: '200', name: 'Ny lokalitet', lat: 59.80, lon: 5.30 },
      ]);

      expect(res.punkter).toHaveLength(1);
      expect(res.punkter[0].lat).toBe(59.80);
      expect(res.punkter[0].lon).toBe(5.30);
    });

    it('faller tilbake til navn-oppslag og teller lokalitet uten treff som manglerKoordinater (selv med obs.position)', () => {
      const observations = [
        {
          id: '1',
          placeName: '  Svortland  ',
          placeId: null,
          species: { taxonName: 'Gråspurv' },
          count: 4,
          timestamp: '2026-12-06T09:00:00',
        },
        {
          id: '2',
          placeName: 'Egen plass',
          placeId: null,
          species: { taxonName: 'Svarttrost' },
          count: 1,
          timestamp: '2026-12-06T09:15:00',
          position: { lat: 59.79, lon: 5.21 },
        },
        {
          id: '3',
          placeName: 'Uten GPS',
          placeId: null,
          species: { taxonName: 'Skjære' },
          count: 2,
          timestamp: '2026-12-06T09:30:00',
          position: { lat: 59.795, lon: 5.181, isFallback: true },
        },
      ];

      const res = samleFunnPerLokalitet(observations, [
        { id: '999', name: 'svortland', lat: 59.796, lon: 5.182 },
      ]);

      expect(res.punkter).toHaveLength(1);
      expect(res.punkter[0]).toMatchObject({
        placeName: 'Svortland',
        lat: 59.796,
        lon: 5.182,
      });
      expect(res.manglerKoordinater.map((m) => m.placeName)).toEqual(['Egen plass', 'Uten GPS']);
    });

    it('summerer antall når samme art er registrert flere ganger på samme lokalitet', () => {
      const observations = [
        {
          id: '1',
          placeName: 'Moster',
          placeId: '300',
          species: { taxonName: 'kjøttmeis' },
          count: 2,
          timestamp: '2026-12-06T08:00:00',
          position: { lat: 59.70, lon: 5.38 },
        },
        {
          id: '2',
          placeName: 'Moster',
          placeId: '300',
          species: { taxonName: 'kjøttmeis' },
          count: 3,
          timestamp: '2026-12-06T11:00:00',
          position: { lat: 59.70, lon: 5.38 },
        },
      ];

      const res = samleFunnPerLokalitet(observations, [
        { id: '300', name: 'Moster', lat: 59.70, lon: 5.38 },
      ]);
      expect(res.punkter[0].antallObservasjoner).toBe(2);
      expect(res.punkter[0].arter).toEqual([
        { navn: 'kjøttmeis', antall: 5, observasjoner: 2 },
      ]);
    });
  });

  describe('formaterFunnDato', () => {
    it('formaterer én dato på norsk', () => {
      expect(formaterFunnDato(['2026-12-06'])).toBe('6. desember 2026');
    });

    it('formaterer datospann innenfor samme måned og over måneds-/årsskifte', () => {
      expect(formaterFunnDato(['2026-12-05', '2026-12-06'])).toBe('5.–6. desember 2026');
      expect(formaterFunnDato(['2026-11-30', '2026-12-06'])).toBe('30. november – 6. desember 2026');
      expect(formaterFunnDato(['2025-12-30', '2026-01-02'])).toBe('30. desember 2025 – 2. januar 2026');
      expect(formaterFunnDato([])).toBe('');
    });
  });

  describe('lagFunnSirkelStorrelse', () => {
    it('tilpasser sirkeldiameter etter antall sifre', () => {
      expect(lagFunnSirkelStorrelse(1)).toBe(34);
      expect(lagFunnSirkelStorrelse(9)).toBe(34);
      expect(lagFunnSirkelStorrelse(10)).toBe(38);
      expect(lagFunnSirkelStorrelse(99)).toBe(38);
      expect(lagFunnSirkelStorrelse(120)).toBe(44);
    });
  });

  describe('byggFunnPopupDom', () => {
    it('bygger popup med lokalitetsnavn, dato og «art × antall» uten å tolke HTML', () => {
      const dom = byggFunnPopupDom({
        placeName: 'Rekkje, aust <script>alert(1)</script>',
        antallObservasjoner: 3,
        datoer: ['2026-12-06'],
        arter: [
          { navn: 'kjøttmeis', antall: 1 },
          { navn: 'kråke', antall: 1 },
          { navn: 'stillits', antall: null },
        ],
      });

      expect(dom.querySelector('.obs-map-popup-header')).not.toBeNull();
      expect(dom.querySelector('.obs-map-popup-pin')?.textContent).toBe('📍');
      expect(dom.querySelector('.obs-map-popup-title').textContent).toBe('Rekkje, aust <script>alert(1)</script>');
      expect(dom.querySelector('script')).toBeNull();
      expect(dom.querySelector('.obs-map-popup-date').textContent).toBe('6. desember 2026');

      const rader = Array.from(dom.querySelectorAll('.obs-map-popup-list li')).map((li) => li.textContent);
      expect(rader).toEqual([
        'kjøttmeis × 1',
        'kråke × 1',
        'stillits',
      ]);
    });
  });

  describe('samleKjenteLokaliteterForFunnKart', () => {
    it('finn koordinatar frå både bbox-cache, lastBboxSites, unfilteredAoSites og gjeldande stad', () => {
      localStorage.setItem('ao_bbox_cache_v1', JSON.stringify([
        {
          lat: 59.79,
          lon: 5.20,
          radius: 1000,
          ts: Date.now(),
          sites: [{ id: 501, name: 'Busthårnsåta', lat: 59.791, lon: 5.202 }],
        },
      ]));

      const kjente = samleKjenteLokaliteterForFunnKart({
        currentAoSites: [],
        lastBboxSites: [{ id: 502, name: 'Svortland', lat: 59.796, lon: 5.199 }],
        unfilteredAoSites: [{ id: 503, name: 'Rekkje', lat: 59.751, lon: 5.183 }],
        cachedBboxSites: getCachedBboxSites(),
        currentPlaceName: 'Søre Ingebriktsbakkjen',
        currentPlaceId: 504,
        currentPlaceCoords: { lat: 59.78, lon: 5.19 },
        savedCurrentPlace: {
          placeName: 'Mosterhamn',
          placeId: 505,
          coords: { lat: 59.701, lon: 5.389 },
        },
      });

      const obs = [
        { placeName: 'Busthårnsåta', placeId: 501, species: { taxonName: 'Kråke' }, count: 2, timestamp: '2026-12-25T10:00:00' },
        { placeName: 'Svortland', placeId: 502, species: { taxonName: 'Blåmeis' }, count: 1, timestamp: '2026-12-25T10:05:00' },
        { placeName: 'Søre Ingebriktsbakkjen', placeId: 504, species: { taxonName: 'Svarttrost' }, count: 1, timestamp: '2026-12-25T10:10:00' },
        { placeName: 'Mosterhamn', placeId: 505, species: { taxonName: 'Ærfugl' }, count: 3, timestamp: '2026-12-25T10:15:00' },
      ];

      const res = samleFunnPerLokalitet(obs, kjente);
      expect(res.punkter).toHaveLength(4);
      expect(res.manglerKoordinater).toHaveLength(0);
      expect(res.totalObservasjoner).toBe(4);
    });
  });

  describe('byggReturTilListeUrl', () => {
    it('byggjer trygg retur-URL som opnar lista på hovudsida og arter.html', () => {
      expect(byggReturTilListeUrl({ pathname: '/', search: '' })).toBe('/?open=list');
      expect(byggReturTilListeUrl({ pathname: '/arter.html', search: '?gruppe=11' })).toBe('/arter.html?gruppe=11&open=list');
      expect(byggReturTilListeUrl({ pathname: '/', search: '?open=list&tab=fellestur', tab: 'privat' })).toBe('/?open=list&tab=privat');
      expect(byggReturTilListeUrl({ pathname: '/', search: '?tab=fellestur', tab: null })).toBe('/?open=list');
    });

    it('avviser eksterne/protokoll-relative stiar og fell tilbake til /?open=list', () => {
      expect(byggReturTilListeUrl({ pathname: '//evil.example', search: '' })).toBe('/?open=list');
      expect(byggReturTilListeUrl({ pathname: 'https://evil.example', search: '' })).toBe('/?open=list');
    });
  });
});
