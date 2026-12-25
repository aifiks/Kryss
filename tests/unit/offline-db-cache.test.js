import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  getAllOfflineLocations,
  getOfflineAreas,
  saveOfflineAreaLocations,
  saveOpportunisticOfflineLocations,
  deleteOfflineArea,
  clearOfflineDatabase,
  invalidateOfflineLocationsCache,
  TILE_TTL_DAYS,
  TILE_TTL_MS,
  getAreaTileExpiryStatus,
  ensureOfflineAreaTileTimestamps,
  updateOfflineAreaTileTimestamps,
  cleanupExpiredAreaTilesIfOnline,
  getExpiredOfflineAreas,
  checkStorageQuotaForTiles,
  syncOfflineAreas,
  MAP_TILE_CACHE_NAME,
} from '../../public/js/offline-db.js';
import { calculateTilesForBounds } from '../../public/js/offline-area.js';

function createMockIndexedDb() {
  const stores = {
    areas: new Map(),
    locations: new Map(),
  };
  let getAllCalls = 0;

  function makeRequest(valueFn) {
    const req = { result: undefined, onsuccess: null, onerror: null };
    queueMicrotask(() => {
      req.result = valueFn();
      if (typeof req.onsuccess === 'function') req.onsuccess({ target: req });
    });
    return req;
  }

  function makeStore(name, tx) {
    const map = stores[name];
    return {
      getAll() {
        if (name === 'locations') getAllCalls += 1;
        return makeRequest(() => Array.from(map.values()));
      },
      get(key) {
        return makeRequest(() => map.get(key));
      },
      put(val) {
        const key = name === 'areas' ? val.areaId : val.key;
        map.set(key, val);
        tx._scheduleComplete();
        return makeRequest(() => key);
      },
      delete(keyOrRange) {
        if (typeof keyOrRange === 'object' && keyOrRange && keyOrRange.lower !== undefined) {
          for (const k of Array.from(map.keys())) {
            if (k >= keyOrRange.lower && k <= keyOrRange.upper) map.delete(k);
          }
        } else {
          map.delete(keyOrRange);
        }
        tx._scheduleComplete();
        return makeRequest(() => undefined);
      },
      clear() {
        map.clear();
        tx._scheduleComplete();
        return makeRequest(() => undefined);
      },
    };
  }

  const fakeIdb = {
    open() {
      const req = {
        result: null,
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null,
      };
      const db = {
        objectStoreNames: { contains: (n) => n === 'areas' || n === 'locations' },
        createObjectStore: () => ({}),
        close: () => {},
        transaction() {
          const tx = {
            error: null,
            oncomplete: null,
            onerror: null,
            onabort: null,
            _scheduled: false,
            _scheduleComplete() {
              if (this._scheduled) return;
              this._scheduled = true;
              queueMicrotask(() => {
                queueMicrotask(() => {
                  if (typeof this.oncomplete === 'function') this.oncomplete({});
                });
              });
            },
            objectStore(name) {
              return makeStore(name, tx);
            },
          };
          return tx;
        },
      };
      queueMicrotask(() => {
        req.result = db;
        if (typeof req.onsuccess === 'function') req.onsuccess({ target: req });
      });
      return req;
    },
  };

  return {
    fakeIdb,
    stores,
    getGetAllCalls: () => getAllCalls,
    resetGetAllCalls: () => { getAllCalls = 0; },
  };
}

describe('offline-db minne-cache for getAllOfflineLocations', () => {
  let origIdb;
  let origKeyRange;
  let mock;

  beforeEach(() => {
    origIdb = globalThis.indexedDB;
    origKeyRange = globalThis.IDBKeyRange;
    mock = createMockIndexedDb();
    globalThis.indexedDB = mock.fakeIdb;
    globalThis.IDBKeyRange = { bound: (lower, upper) => ({ lower, upper }) };
    localStorage.clear();
    invalidateOfflineLocationsCache();
  });

  afterEach(() => {
    globalThis.indexedDB = origIdb;
    globalThis.IDBKeyRange = origKeyRange;
    invalidateOfflineLocationsCache();
  });

  it('gjenbrukar cache frå IndexedDB til skriving eller sletting skjer', async () => {
    const bounds = { north: 60.0, south: 59.9, east: 10.8, west: 10.7 };
    const { areaId } = await saveOfflineAreaLocations(bounds, [
      { id: 1, name: 'Pub 1', lat: 59.95, lon: 10.75, isPrivate: false },
    ]);

    mock.resetGetAllCalls();
    const first = await getAllOfflineLocations();
    const second = await getAllOfflineLocations();
    expect(first).toHaveLength(1);
    expect(second).toHaveLength(1);
    expect(mock.getGetAllCalls()).toBe(1);

    // Endring av returnert objekt skal ikkje forureina cachen
    first[0].name = 'MUTERT';
    const third = await getAllOfflineLocations();
    expect(third[0].name).toBe('Pub 1');

    // Opportunistisk skriving ugyldiggjer cachen
    await saveOpportunisticOfflineLocations([
      { id: 2, name: 'Pub 2', lat: 59.96, lon: 10.76, isPrivate: false },
    ]);
    const afterSave = await getAllOfflineLocations();
    expect(afterSave).toHaveLength(2);
    expect(mock.getGetAllCalls()).toBe(2);

    // Sletting av område ugyldiggjer cachen
    await deleteOfflineArea(areaId);
    const afterDelete = await getAllOfflineLocations();
    expect(afterDelete.map((s) => s.id)).toEqual([2]);
    expect(mock.getGetAllCalls()).toBe(3);

    // Tømming av DB ugyldiggjer cachen
    await clearOfflineDatabase();
    const afterClear = await getAllOfflineLocations();
    expect(afterClear).toHaveLength(0);
    expect(mock.getGetAllCalls()).toBe(4);
  });

  it('bruk personvernfilter på kvar lesing sjølv ved cache-treff', async () => {
    localStorage.setItem('showPrivateSitesOnMap', '1');
    const bounds = { north: 60.0, south: 59.9, east: 10.8, west: 10.7 };
    await saveOfflineAreaLocations(
      bounds,
      [
        { id: 1, name: 'Offentleg', lat: 59.95, lon: 10.75, isPrivate: false },
        { id: 2, name: 'Andre sin private', lat: 59.95, lon: 10.75, isPrivate: true, isMine: false },
      ],
      { showOthersPrivate: true },
    );

    mock.resetGetAllCalls();
    const medPrivate = await getAllOfflineLocations();
    expect(medPrivate).toHaveLength(2);

    localStorage.setItem('showPrivateSitesOnMap', '0');
    const utanPrivate = await getAllOfflineLocations();
    expect(utanPrivate.map((s) => s.id)).toEqual([1]);
    expect(mock.getGetAllCalls()).toBe(1);
  });

  it('gir eksisterande område utan tidsstempel ny 180-dagars nedteljing utan å røra lokalitetar', async () => {
    const now = Date.UTC(2026, 6, 1);
    const bounds = { north: 60.01, south: 60.0, east: 10.72, west: 10.7 };
    mock.stores.areas.set('legacy_1', {
      areaId: 'legacy_1',
      name: 'Gammalt område',
      bounds,
      downloadedAt: '2025-01-01T10:00:00.000Z',
      count: 1,
    });
    mock.stores.locations.set('legacy_1::10', {
      key: 'legacy_1::10',
      siteId: '10',
      areaId: 'legacy_1',
      id: 10,
      name: 'Gammal lokalitet',
      lat: 60.005,
      lon: 10.71,
      isPrivate: false,
      site: {
        id: 10,
        name: 'Gammal lokalitet',
        lat: 60.005,
        lon: 10.71,
        isPrivate: false,
      },
    });

    const areas = await ensureOfflineAreaTileTimestamps({ now });
    expect(areas).toHaveLength(1);
    expect(areas[0].tilesDownloadedAt).toBe(new Date(now).toISOString());
    expect(areas[0].tilesExpiresAt).toBe(new Date(now + TILE_TTL_MS).toISOString());

    const status = getAreaTileExpiryStatus(areas[0], now);
    expect(status.expired).toBe(false);
    expect(status.daysLeft).toBe(TILE_TTL_DAYS);

    const locs = await getAllOfflineLocations();
    expect(locs).toHaveLength(1);
    expect(locs[0].name).toBe('Gammal lokalitet');
  });

  it('ryddar utløpte kartfliser BERRE når eininga er online, bevarer overlappande fliser og slettar aldri område/lokalitetar', async () => {
    const boundsA = { north: 60.02, south: 60.0, east: 10.74, west: 10.7 };
    const boundsB = { north: 60.02, south: 60.0, east: 10.78, west: 10.72 }; // Overlappar A

    const tilesA = calculateTilesForBounds(boundsA);
    const tilesB = calculateTilesForBounds(boundsB);
    const setB = new Set(tilesB.map((t) => t.url));
    const sharedUrl = tilesA.find((t) => setB.has(t.url))?.url;
    const onlyAUrl = tilesA.find((t) => !setB.has(t.url))?.url;
    expect(sharedUrl).toBeTruthy();
    expect(onlyAUrl).toBeTruthy();

    const tileStore = new Map();
    for (const t of [...tilesA, ...tilesB]) tileStore.set(t.url, 'png');
    const mockCaches = {
      open: vi.fn(async () => ({
        delete: vi.fn(async (url) => tileStore.delete(url)),
      })),
    };

    const now = Date.UTC(2026, 11, 1);
    const { areaId: idA } = await saveOfflineAreaLocations(boundsA, [
      { id: 101, name: 'Lokalitet i A', lat: 60.01, lon: 10.71, isPrivate: false },
    ], { now });
    await saveOfflineAreaLocations(boundsB, [
      { id: 102, name: 'Lokalitet i B', lat: 60.01, lon: 10.75, isPrivate: false },
    ], { now });

    // Gjer område A utløpt
    const recA = mock.stores.areas.get(idA);
    recA.tilesDownloadedAt = new Date(now - TILE_TTL_MS - 10_000).toISOString();
    recA.tilesExpiresAt = new Date(now - 10_000).toISOString();
    mock.stores.areas.set(idA, recA);

    // 1. Offline i felt: skal ALDRI sletta nokon fliser
    const offlineRes = await cleanupExpiredAreaTilesIfOnline({
      now,
      isOnline: false,
      cacheStorage: mockCaches,
    });
    expect(offlineRes.skippedOffline).toBe(true);
    expect(tileStore.has(onlyAUrl)).toBe(true);
    expect(tileStore.has(sharedUrl)).toBe(true);

    // 2. Online: skal sletta berre flisene som ikkje overlappar aktivt område B
    const onlineRes = await cleanupExpiredAreaTilesIfOnline({
      now,
      isOnline: true,
      cacheStorage: mockCaches,
    });
    expect(onlineRes.skippedOffline).toBe(false);
    expect(onlineRes.cleanedAreas).toBe(1);
    expect(tileStore.has(onlyAUrl)).toBe(false);
    expect(tileStore.has(sharedUrl)).toBe(true);

    // Område A og lokalitetane i A skal framleis liggja trygt i IndexedDB
    const areasAfter = await getOfflineAreas();
    expect(areasAfter).toHaveLength(2);
    expect((await getExpiredOfflineAreas({ now })).map((a) => a.areaId)).toEqual([idA]);
    const locsAfter = await getAllOfflineLocations();
    expect(locsAfter.map((l) => l.id)).toContain(101);

    // Oppfrisking av A nullstiller TTL og fjernar det frå utløpt-lista
    await updateOfflineAreaTileTimestamps(idA, { now, tileCount: tilesA.length });
    expect(await getExpiredOfflineAreas({ now })).toHaveLength(0);
  });

  it('deleteOfflineArea fjernar kartfliser frå Cache API utan å røra overlappande fliser frå anna aktivt område', async () => {
    const boundsA = { north: 60.02, south: 60.0, east: 10.74, west: 10.7 };
    const boundsB = { north: 60.02, south: 60.0, east: 10.78, west: 10.72 };
    const tilesA = calculateTilesForBounds(boundsA);
    const tilesB = calculateTilesForBounds(boundsB);
    const setB = new Set(tilesB.map((t) => t.url));
    const sharedUrl = tilesA.find((t) => setB.has(t.url))?.url;
    const onlyAUrl = tilesA.find((t) => !setB.has(t.url))?.url;

    const tileStore = new Map();
    for (const t of [...tilesA, ...tilesB]) tileStore.set(t.url, 'png');
    const mockCaches = {
      open: vi.fn(async (name) => {
        expect(name).toBe(MAP_TILE_CACHE_NAME);
        return { delete: vi.fn(async (url) => tileStore.delete(url)) };
      }),
    };

    const { areaId: idA } = await saveOfflineAreaLocations(boundsA, []);
    await saveOfflineAreaLocations(boundsB, []);

    await deleteOfflineArea(idA, { cacheStorage: mockCaches });
    expect(tileStore.has(onlyAUrl)).toBe(false);
    expect(tileStore.has(sharedUrl)).toBe(true);
  });

  it('checkStorageQuotaForTiles avviser når lagringskvote er for knapp', async () => {
    const lowQuota = await checkStorageQuotaForTiles(500, {
      estimateFn: async () => ({ quota: 10 * 1024 * 1024, usage: 9 * 1024 * 1024 }),
    });
    expect(lowQuota.ok).toBe(false);

    const plentyQuota = await checkStorageQuotaForTiles(500, {
      estimateFn: async () => ({ quota: 500 * 1024 * 1024, usage: 20 * 1024 * 1024 }),
    });
    expect(plentyQuota.ok).toBe(true);
  });

  it('saveOfflineAreaLocations bevarer eksisterande TTL-tidsstempel ved oppdatering av eksisterande område', async () => {
    const bounds = { north: 60.02, south: 60.0, east: 10.74, west: 10.7 };
    const t0 = Date.UTC(2026, 0, 1);
    const tLater = Date.UTC(2026, 3, 1);

    const { areaId } = await saveOfflineAreaLocations(bounds, [
      { id: 1, name: 'Gamle', lat: 60.01, lon: 10.71, isPrivate: false },
    ], { now: t0 });

    const before = (await getOfflineAreas()).find((a) => a.areaId === areaId);
    expect(before.tilesDownloadedAt).toBe(new Date(t0).toISOString());
    expect(before.tilesExpiresAt).toBe(new Date(t0 + TILE_TTL_MS).toISOString());

    // Oppdatering av lokalitetar seinare skal IKKJE nullstilla 180-dagars TTL
    await saveOfflineAreaLocations(bounds, [
      { id: 1, name: 'Gamle', lat: 60.01, lon: 10.71, isPrivate: false },
      { id: 2, name: 'Ny', lat: 60.015, lon: 10.72, isPrivate: false },
    ], { now: tLater });

    const after = (await getOfflineAreas()).find((a) => a.areaId === areaId);
    expect(after.tilesDownloadedAt).toBe(before.tilesDownloadedAt);
    expect(after.tilesExpiresAt).toBe(before.tilesExpiresAt);
    expect(after.totalCount).toBe(2);

    // Eksplisitt resetTileTimestamps: true nullstiller derimot TTL
    await saveOfflineAreaLocations(bounds, [
      { id: 1, name: 'Gamle', lat: 60.01, lon: 10.71, isPrivate: false },
    ], { now: tLater, resetTileTimestamps: true });

    const afterReset = (await getOfflineAreas()).find((a) => a.areaId === areaId);
    expect(afterReset.tilesDownloadedAt).toBe(new Date(tLater).toISOString());
    expect(afterReset.tilesExpiresAt).toBe(new Date(tLater + TILE_TTL_MS).toISOString());
  });

  it('syncOfflineAreas hoppar over utløpte kart, nullstiller ikkje TTL og stoppar ved kvote/abort/rate-limit', async () => {
    const boundsActive = { north: 60.02, south: 60.0, east: 10.73, west: 10.7 };
    const boundsExpired = { north: 60.08, south: 60.06, east: 10.73, west: 10.7 };
    const t0 = Date.UTC(2026, 0, 1);
    const now = Date.UTC(2026, 4, 1);

    const { areaId: activeId } = await saveOfflineAreaLocations(boundsActive, [], { now: t0 });
    const { areaId: expiredId } = await saveOfflineAreaLocations(boundsExpired, [], { now: t0 });

    // Gjer det andre området utløpt
    const expRec = mock.stores.areas.get(expiredId);
    expRec.tilesDownloadedAt = new Date(now - TILE_TTL_MS - 5000).toISOString();
    expRec.tilesExpiresAt = new Date(now - 5000).toISOString();
    expRec.tilesExpiredCleanedAt = new Date(now - 1000).toISOString();
    mock.stores.areas.set(expiredId, expRec);

    const cachedUrls = new Set();
    const mockCaches = {
      open: async () => ({
        match: async (u) => (cachedUrls.has(u) ? { ok: true } : undefined),
        put: async (u) => { cachedUrls.add(u); },
      }),
    };

    // 1. Utløpt område får ikkje kartflisene lasta ned automatisk, og aktivt område beheld gammal TTL
    const fetchedUrls = [];
    const res1 = await syncOfflineAreas({
      now,
      cacheStorage: mockCaches,
      estimateFn: async () => ({ quota: 500 * 1024 * 1024, usage: 0 }),
      batchDelayMs: 0,
      sleepFn: async () => {},
      fetchSitesByBounds: async () => [],
      fetchTileFn: async (u) => {
        fetchedUrls.push(u);
        return { ok: true, status: 200, clone() { return this; } };
      },
    });
    expect(res1.skippedExpiredAreas).toBe(1);
    expect(res1.syncedAreas).toBe(2);
    const activeAfter = mock.stores.areas.get(activeId);
    expect(activeAfter.tilesExpiresAt).toBe(new Date(t0 + TILE_TTL_MS).toISOString());
    const expiredAfter = mock.stores.areas.get(expiredId);
    expect(expiredAfter.tilesExpiresAt).toBe(expRec.tilesExpiresAt);
    expect(expiredAfter.tilesExpiredCleanedAt).toBe(expRec.tilesExpiredCleanedAt);

    // 2. For låg lagringskvote stoppar syncOfflineAreas med ein gong utan å henta fliser
    cachedUrls.clear();
    const fetchOnLowQuota = vi.fn();
    const resQuota = await syncOfflineAreas({
      now,
      cacheStorage: mockCaches,
      estimateFn: async () => ({ quota: 1024, usage: 1000 }),
      batchDelayMs: 0,
      fetchSitesByBounds: async () => [],
      fetchTileFn: fetchOnLowQuota,
    });
    expect(resQuota.quotaExceeded).toBe(true);
    expect(resQuota.stopReason).toBe('quota');
    expect(fetchOnLowQuota).not.toHaveBeenCalled();

    // 3. AbortController avbryt syncOfflineAreas reint
    const ac = new AbortController();
    ac.abort();
    const resAborted = await syncOfflineAreas({
      now,
      signal: ac.signal,
      cacheStorage: mockCaches,
      fetchSitesByBounds: vi.fn(),
      fetchTileFn: vi.fn(),
    });
    expect(resAborted.aborted).toBe(true);
    expect(resAborted.stopReason).toBe('aborted');
    expect(resAborted.syncedAreas).toBe(0);

    // 4. HTTP 429 stoppar løkka umiddelbart og går ikkje vidare til neste område
    const boundsSecondActive = { north: 60.15, south: 60.13, east: 10.73, west: 10.7 };
    await saveOfflineAreaLocations(boundsSecondActive, [], { now: t0 });
    const siteFetchSpy = vi.fn(async () => []);
    const resRateLimit = await syncOfflineAreas({
      now,
      cacheStorage: mockCaches,
      estimateFn: async () => ({ quota: 500 * 1024 * 1024, usage: 0 }),
      batchDelayMs: 0,
      baseBackoffMs: 0,
      sleepFn: async () => {},
      fetchSitesByBounds: siteFetchSpy,
      fetchTileFn: async () => ({ ok: false, status: 429, headers: { get: () => null } }),
    });
    expect(resRateLimit.rateLimited).toBe(true);
    expect(resRateLimit.stopReason).toBe('rate_limit');
    // Skal ha stoppa etter første aktive område (ikkje halde fram til det tredje)
    expect(siteFetchSpy).toHaveBeenCalledTimes(1);
  });

  it('deleteOfflineArea vernar overlappande fliser frå utløpte men ikkje-rydda område når brukaren er offline', async () => {
    const boundsA = { north: 60.02, south: 60.0, east: 10.74, west: 10.7 };
    const boundsB = { north: 60.02, south: 60.0, east: 10.78, west: 10.72 };
    const tilesA = calculateTilesForBounds(boundsA);
    const tilesB = calculateTilesForBounds(boundsB);
    const setB = new Set(tilesB.map((t) => t.url));
    const sharedUrl = tilesA.find((t) => setB.has(t.url))?.url;
    const onlyAUrl = tilesA.find((t) => !setB.has(t.url))?.url;

    const tileStore = new Map();
    for (const t of [...tilesA, ...tilesB]) tileStore.set(t.url, 'png');
    const mockCaches = {
      open: vi.fn(async () => ({
        delete: vi.fn(async (url) => tileStore.delete(url)),
      })),
    };

    const now = Date.UTC(2026, 11, 1);
    const { areaId: idA } = await saveOfflineAreaLocations(boundsA, [], { now });
    const { areaId: idB } = await saveOfflineAreaLocations(boundsB, [], { now });

    // Gjer område B utløpt, men IKKJE rydda enno (tilesExpiredCleanedAt === null)
    const recB = mock.stores.areas.get(idB);
    recB.tilesDownloadedAt = new Date(now - TILE_TTL_MS - 10_000).toISOString();
    recB.tilesExpiresAt = new Date(now - 10_000).toISOString();
    recB.tilesExpiredCleanedAt = null;
    mock.stores.areas.set(idB, recB);

    // Offline i felt: sletting av A skal ta vare på overlappande fliser som B framleis har i cachen
    const offlineDel = await deleteOfflineArea(idA, { now, isOffline: true, cacheStorage: mockCaches });
    expect(offlineDel.deleted).toBe(true);
    expect(tileStore.has(onlyAUrl)).toBe(false);
    expect(tileStore.has(sharedUrl)).toBe(true);
  });
});
