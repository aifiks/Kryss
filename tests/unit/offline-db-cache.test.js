import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  getAllOfflineLocations,
  saveOfflineAreaLocations,
  saveOpportunisticOfflineLocations,
  deleteOfflineArea,
  clearOfflineDatabase,
  invalidateOfflineLocationsCache,
} from '../../public/js/offline-db.js';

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
});
