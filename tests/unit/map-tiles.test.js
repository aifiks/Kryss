import { describe, it, expect, beforeEach, vi } from 'vitest';

const store = {};
vi.stubGlobal('localStorage', {
  getItem: vi.fn((key) => store[key] ?? null),
  setItem: vi.fn((key, value) => { store[key] = String(value); }),
  removeItem: vi.fn((key) => { delete store[key]; }),
});

const {
  OSM_URL_TEMPLATE,
  KARTVERKET_TOPO_URL_TEMPLATE,
  BLANK_TILE_DATA_URL,
  MAP_TILE_CACHE_NAME,
  createCachedTileLayer,
  resolveInitialBaseLayerName,
  savePreferredBaseLayerName,
  loadPreferredBaseLayerName,
  buildTileUrl,
  cancelAllPendingTileLoads,
} = await import('../../public/js/map-tiles.js');

function createFakeLeafletWithExtend() {
  return {
    DomEvent: {
      on: (el, ev, fn) => el.addEventListener(ev, fn),
    },
    Util: {
      bind: (fn, ctx, ...args) => (...rest) => fn.call(ctx, ...args, ...rest),
    },
    TileLayer: {
      extend(proto) {
        function Ctor(urlTemplate, options = {}) {
          this._url = urlTemplate;
          this.options = options;
        }
        Ctor.prototype = {
          getTileUrl(coords) {
            return buildTileUrl(this._url, coords);
          },
          _tileOnLoad(done, tile) {
            if (done) done(null, tile);
          },
          _tileOnError(done, tile, err) {
            if (done) done(err || new Error('tile error'), tile);
          },
          ...proto,
        };
        return Ctor;
      },
    },
  };
}

describe('map-tiles.js (delt kartgrunnlag og offline flis-cache)', () => {
  beforeEach(() => {
    for (const k of Object.keys(store)) delete store[k];
  });

  it('velger Kartverket Topo i offline-modus og OpenStreetMap eller lagret preferanse ellers', () => {
    expect(resolveInitialBaseLayerName({ offline: false })).toBe('OpenStreetMap');
    expect(resolveInitialBaseLayerName({ offline: true })).toBe('Kartverket Topo');

    savePreferredBaseLayerName('Kartverket Gråtone');
    expect(loadPreferredBaseLayerName()).toBe('Kartverket Gråtone');
    expect(resolveInitialBaseLayerName({ offline: false })).toBe('Kartverket Gråtone');
    expect(resolveInitialBaseLayerName({ offline: true })).toBe('Kartverket Topo');
  });

  it('henter nedlastet Kartverket Topo-flis fra Cache API i offline-modus også når valgt lag er OSM', async () => {
    localStorage.setItem('network_mode_v1', 'offline');

    const coords = { z: 15, x: 16856, y: 9512 };
    const topoUrl = buildTileUrl(KARTVERKET_TOPO_URL_TEMPLATE, coords);
    const fakeBlob = new Blob(['png-bytes'], { type: 'image/png' });
    const fakeCache = {
      match: vi.fn(async (url) => {
        if (url === topoUrl) {
          return { type: 'cors', blob: async () => fakeBlob };
        }
        return undefined;
      }),
    };

    const origCaches = window.caches;
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    window.caches = { open: vi.fn(async () => fakeCache) };
    URL.createObjectURL = vi.fn(() => 'blob:offline-topo-tile');
    URL.revokeObjectURL = vi.fn();

    try {
      const fakeL = createFakeLeafletWithExtend();
      const osmLayer = createCachedTileLayer(fakeL, OSM_URL_TEMPLATE, { crossOrigin: 'anonymous' });
      const tile = osmLayer.createTile(coords, vi.fn());

      // Vent på asynkront cache-oppslag
      await new Promise((r) => setTimeout(r, 20));

      expect(window.caches.open).toHaveBeenCalledWith(MAP_TILE_CACHE_NAME);
      expect(tile.src).toBe('blob:offline-topo-tile');
    } finally {
      window.caches = origCaches;
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
    }
  });

  it('returnerer tom flis (BLANK_TILE_DATA_URL) i offline-modus når ingen fliser ligger i cache', async () => {
    localStorage.setItem('network_mode_v1', 'offline');

    const fakeCache = { match: vi.fn(async () => undefined) };
    const origCaches = window.caches;
    window.caches = { open: vi.fn(async () => fakeCache) };

    try {
      const fakeL = createFakeLeafletWithExtend();
      const topoLayer = createCachedTileLayer(fakeL, KARTVERKET_TOPO_URL_TEMPLATE, { crossOrigin: 'anonymous' });
      const onTileResult = vi.fn();
      const layerWithHook = createCachedTileLayer(
        fakeL,
        KARTVERKET_TOPO_URL_TEMPLATE,
        { crossOrigin: 'anonymous' },
        { onTileResult }
      );
      const tile = layerWithHook.createTile({ z: 15, x: 1, y: 1 }, vi.fn());
      expect(topoLayer).not.toBeNull();

      await new Promise((r) => setTimeout(r, 20));
      expect(tile.src).toBe(BLANK_TILE_DATA_URL);
      expect(onTileResult).toHaveBeenCalledWith(false);
    } finally {
      window.caches = origCaches;
    }
  });

  it('set berre crossOrigin for eksterne http(s)-URL-ar, ikkje for blob: eller data:', async () => {
    localStorage.setItem('network_mode_v1', 'offline');
    const coords = { z: 15, x: 16856, y: 9512 };
    const topoUrl = buildTileUrl(KARTVERKET_TOPO_URL_TEMPLATE, coords);
    const fakeBlob = new Blob(['png'], { type: 'image/png' });
    const fakeCache = {
      match: vi.fn(async (url) => (url === topoUrl ? { type: 'cors', blob: async () => fakeBlob } : undefined)),
    };

    const origCaches = window.caches;
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    window.caches = { open: vi.fn(async () => fakeCache) };
    URL.createObjectURL = vi.fn(() => 'blob:offline-no-cors');
    URL.revokeObjectURL = vi.fn();

    try {
      const fakeL = createFakeLeafletWithExtend();
      const topoLayer = createCachedTileLayer(fakeL, KARTVERKET_TOPO_URL_TEMPLATE, { crossOrigin: 'anonymous' });
      const blobTile = topoLayer.createTile(coords, vi.fn());
      await new Promise((r) => setTimeout(r, 20));
      expect(blobTile.src).toBe('blob:offline-no-cors');
      expect(blobTile.getAttribute('crossorigin')).toBeNull();

      const emptyTile = topoLayer.createTile({ z: 15, x: 9, y: 9 }, vi.fn());
      await new Promise((r) => setTimeout(r, 20));
      expect(emptyTile.src).toBe(BLANK_TILE_DATA_URL);
      expect(emptyTile.getAttribute('crossorigin')).toBeNull();
    } finally {
      window.caches = origCaches;
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
    }
  });

  it('fell tilbake til cache etter timeout i online-modus utan å telja som blank flis', async () => {
    localStorage.setItem('network_mode_v1', 'online');
    const coords = { z: 15, x: 16856, y: 9512 };
    const topoUrl = buildTileUrl(KARTVERKET_TOPO_URL_TEMPLATE, coords);
    const fakeBlob = new Blob(['png'], { type: 'image/png' });
    const fakeCache = {
      match: vi.fn(async (url) => (url === topoUrl ? { type: 'cors', blob: async () => fakeBlob } : undefined)),
    };

    const origCaches = window.caches;
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    window.caches = { open: vi.fn(async () => fakeCache) };
    URL.createObjectURL = vi.fn(() => 'blob:rescued-online-tile');
    URL.revokeObjectURL = vi.fn();

    try {
      const fakeL = createFakeLeafletWithExtend();
      const onTileResult = vi.fn();
      const topoLayer = createCachedTileLayer(
        fakeL,
        KARTVERKET_TOPO_URL_TEMPLATE,
        { crossOrigin: 'anonymous' },
        { onTileResult, networkTimeoutMs: 25 },
      );

      const tile = topoLayer.createTile(coords, vi.fn());
      expect(tile.src).toBe(topoUrl);
      expect(tile.getAttribute('crossorigin')).toBe('anonymous');

      await new Promise((r) => setTimeout(r, 60));
      expect(tile.src).toBe('blob:rescued-online-tile');
      expect(tile.getAttribute('crossorigin')).toBeNull();
      // Simuler at blob-biletet vert ferdig lasta
      tile.dispatchEvent(new Event('load'));
      expect(onTileResult).toHaveBeenCalledWith(true);
      expect(onTileResult).not.toHaveBeenCalledWith(false);
    } finally {
      window.caches = origCaches;
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
    }
  });

  it('i hybrid-modus med OSM ventar flisa på nettverk/timeout før cache-fallback slår inn', async () => {
    localStorage.setItem('network_mode_v1', 'hybrid');
    const coords = { z: 15, x: 16856, y: 9512 };
    const osmUrl = buildTileUrl(OSM_URL_TEMPLATE, coords);
    const topoUrl = buildTileUrl(KARTVERKET_TOPO_URL_TEMPLATE, coords);
    const fakeBlob = new Blob(['png'], { type: 'image/png' });
    const fakeCache = {
      match: vi.fn(async (url) => (url === topoUrl ? { type: 'cors', blob: async () => fakeBlob } : undefined)),
    };

    const origCaches = window.caches;
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    window.caches = { open: vi.fn(async () => fakeCache) };
    URL.createObjectURL = vi.fn(() => 'blob:hybrid-osm-fallback');
    URL.revokeObjectURL = vi.fn();

    try {
      const fakeL = createFakeLeafletWithExtend();
      const onTileResult = vi.fn();
      const osmLayer = createCachedTileLayer(
        fakeL,
        OSM_URL_TEMPLATE,
        { crossOrigin: 'anonymous' },
        { onTileResult, networkTimeoutMs: 40 },
      );

      const tile = osmLayer.createTile(coords, vi.fn());
      await new Promise((r) => setTimeout(r, 15));
      // Skal framleis prøva OSM frå nettverk før timeout (ikkje blanda Topo direkte)
      expect(tile.src).toBe(osmUrl);

      // Ved timeout fell ho tilbake til cacha Kartverket Topo utan blankflis-teljing
      await new Promise((r) => setTimeout(r, 55));
      expect(tile.src).toBe('blob:hybrid-osm-fallback');
      expect(onTileResult).not.toHaveBeenCalledWith(false);
    } finally {
      window.caches = origCaches;
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
    }
  });

  it('kansellerer ventande nettverksfliser reint ved cancelAllPendingTileLoads()', async () => {
    localStorage.setItem('network_mode_v1', 'online');
    const coords = { z: 15, x: 16856, y: 9512 };
    const topoUrl = buildTileUrl(KARTVERKET_TOPO_URL_TEMPLATE, coords);
    const fakeCache = { match: vi.fn(async () => undefined) };

    const origCaches = window.caches;
    window.caches = { open: vi.fn(async () => fakeCache) };

    try {
      const fakeL = createFakeLeafletWithExtend();
      const onTileResult = vi.fn();
      const topoLayer = createCachedTileLayer(
        fakeL,
        KARTVERKET_TOPO_URL_TEMPLATE,
        { crossOrigin: 'anonymous' },
        { onTileResult, networkTimeoutMs: 30 },
      );

      const tile = topoLayer.createTile(coords, vi.fn());
      expect(tile.src).toBe(topoUrl);

      cancelAllPendingTileLoads();
      expect(tile.getAttribute('src')).toBeNull();

      await new Promise((r) => setTimeout(r, 60));
      // Verken fallback eller blank-flis skal slå inn etter kansellering
      expect(tile.getAttribute('src')).toBeNull();
      expect(onTileResult).not.toHaveBeenCalled();
    } finally {
      window.caches = origCaches;
    }
  });

  it('let onFallbackSource fyra på nytt etter _clearFallbackAttributions() (t.d. modusbyte på minikartet)', () => {
    const fakeL = createFakeLeafletWithExtend();
    const onFallbackSource = vi.fn();
    const addAttribution = vi.fn();
    const removeAttribution = vi.fn();
    const fakeMap = { attributionControl: { addAttribution, removeAttribution } };

    const osmLayer = createCachedTileLayer(
      fakeL,
      OSM_URL_TEMPLATE,
      { crossOrigin: 'anonymous' },
      { onFallbackSource },
    );
    osmLayer._map = fakeMap;

    // Første fallback frå OSM til Kartverket Topo
    osmLayer._syncFallbackAttribution(KARTVERKET_TOPO_URL_TEMPLATE);
    expect(onFallbackSource).toHaveBeenCalledTimes(1);
    expect(addAttribution).toHaveBeenCalledTimes(1);

    // Duplikat før nullstilling blir deduplisert
    osmLayer._syncFallbackAttribution(KARTVERKET_TOPO_URL_TEMPLATE);
    expect(onFallbackSource).toHaveBeenCalledTimes(1);

    // Modusbyte / forceRedraw nullstiller fallback-krediteringa
    osmLayer._clearFallbackAttributions(fakeMap);
    expect(removeAttribution).toHaveBeenCalledTimes(1);

    // Neste fallback til Kartverket må fyra onFallbackSource på nytt så minikartet får © Kartverket att
    osmLayer._syncFallbackAttribution(KARTVERKET_TOPO_URL_TEMPLATE);
    expect(onFallbackSource).toHaveBeenCalledTimes(2);
    expect(addAttribution).toHaveBeenCalledTimes(2);
  });
});
