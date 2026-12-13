import { describe, it, expect, vi } from 'vitest';
import { oppdaterOpprettedeLokaliteterIKo } from '../../public/js/export-operations.js';

describe('oppdaterOpprettedeLokaliteterIKo', () => {
  it('erstattar tempId med ekte siteId både i privat cache og på attståande observasjonar i køen', () => {
    const tempId = -1700000123456;
    const newSiteInfo = {
      siteName: 'Hiskhovet',
      longitude: 5.13,
      latitude: 59.72,
      isPolygon: false,
      polygonCoordinates: null,
      accuracy: 25,
    };
    const cached = [
      { id: tempId, name: 'Hiskhovet', lat: 59.72, lon: 5.13, isMine: true, isPrivate: true, pendingAo3Create: true, newSiteInfo },
      { id: 42, name: 'Annan lokalitet', lat: 60.0, lon: 5.0, isMine: true, isPrivate: true },
    ];
    let lagraCache = null;
    const saveCachedSites = vi.fn((sites) => { lagraCache = sites; });

    const observations = [
      { species: { taxonId: 4372 }, placeId: tempId, newSiteInfo: { ...newSiteInfo }, sentTs: '2026-12-13T08:00:00Z' },
      // Attståande usend observasjon i køen som peikar til same tempId
      { species: { taxonId: 4373 }, placeId: tempId, newSiteInfo: { ...newSiteInfo } },
      // Observasjon på annan lokalitet skal vera urørt
      { species: { taxonId: 4374 }, placeId: 42 },
    ];

    const endra = oppdaterOpprettedeLokaliteterIKo(
      { [String(tempId)]: 98765 },
      observations,
      { getCachedSites: () => cached, saveCachedSites },
    );

    expect(endra).toBe(true);
    expect(saveCachedSites).toHaveBeenCalledTimes(1);
    expect(lagraCache[0]).toEqual({
      id: 98765,
      name: 'Hiskhovet',
      lat: 59.72,
      lon: 5.13,
      isMine: true,
      isPrivate: true,
    });
    expect(observations[0].placeId).toBe(98765);
    expect(observations[0].newSiteInfo).toBeUndefined();
    expect(observations[1].placeId).toBe(98765);
    expect(observations[1].newSiteInfo).toBeUndefined();
    expect(observations[2].placeId).toBe(42);
  });
});
