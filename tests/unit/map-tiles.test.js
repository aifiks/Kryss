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
  KARTVERKET_GRAYSCALE_URL_TEMPLATE,
  BLANK_TILE_DATA_URL,
  MAP_TILE_CACHE_NAME,
  createCachedTileLayer,
  resolveInitialBaseLayerName,
  savePreferredBaseLayerName,
  loadPreferredBaseLayerName,
  getBaseLayerAttributionHtml,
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

  it('returnerer aldri cacha Kartverket-fliser når aktivt lag er OpenStreetMap i offline-modus', async () => {
    localStorage.setItem('network_mode_v1', 'offline');

    const coords = { z: 15, x: 16856, y: 9512 };
    const topoUrl = buildTileUrl(KARTVERKET_TOPO_URL_TEMPLATE, coords);
    const osmUrl = buildTileUrl(OSM_URL_TEMPLATE, coords);
    const fakeBlob = new Blob(['png-bytes'], { type: 'image/png' });
    let cacheOsm = false;
    const fakeCache = {
      match: vi.fn(async (url) => {
        if (url === topoUrl) {
          return { type: 'cors', blob: async () => fakeBlob };
        }
        if (cacheOsm && url === osmUrl) {
          return { type: 'cors', blob: async () => fakeBlob };
        }
        return undefined;
      }),
    };

    const origCaches = window.caches;
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    window.caches = { open: vi.fn(async () => fakeCache) };
    URL.createObjectURL = vi.fn(() => 'blob:offline-osm-tile');
    URL.revokeObjectURL = vi.fn();

    try {
      const fakeL = createFakeLeafletWithExtend();
      const osmLayer = createCachedTileLayer(fakeL, OSM_URL_TEMPLATE, { crossOrigin: 'anonymous' });

      // Berre Kartverket Topo i cache -> OSM må gi tom flis (aldri Kartverket-flis)
      const tileWithoutOsm = osmLayer.createTile(coords, vi.fn());
      await new Promise((r) => setTimeout(r, 20));
      expect(window.caches.open).toHaveBeenCalledWith(MAP_TILE_CACHE_NAME);
      expect(tileWithoutOsm.src).toBe(BLANK_TILE_DATA_URL);
      expect(fakeCache.match).not.toHaveBeenCalledWith(topoUrl);

      // Med cacha OSM-flis -> OSM returnerer si eiga flis
      cacheOsm = true;
      const tileWithOsm = osmLayer.createTile(coords, vi.fn());
      await new Promise((r) => setTimeout(r, 20));
      expect(tileWithOsm.src).toBe('blob:offline-osm-tile');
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

  it('i hybrid-modus med OSM ventar flisa på nettverk/timeout og fell aldri tilbake til Kartverket-flis', async () => {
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
    URL.createObjectURL = vi.fn(() => 'blob:should-not-use-topo');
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
      // Prøver OSM frå nettverk før timeout
      expect(tile.src).toBe(osmUrl);

      // Ved timeout må ho gi tom flis (aldri falla tilbake til Kartverket Topo)
      await new Promise((r) => setTimeout(r, 55));
      expect(tile.src).toBe(BLANK_TILE_DATA_URL);
      expect(fakeCache.match).not.toHaveBeenCalledWith(topoUrl);
      expect(onTileResult).toHaveBeenCalledWith(false);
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

  it('let Kartverket Gråtone falla tilbake til Kartverket Topo i offline-modus, men aldri til OSM', async () => {
    localStorage.setItem('network_mode_v1', 'offline');
    const coords = { z: 15, x: 16856, y: 9512 };
    const topoUrl = buildTileUrl(KARTVERKET_TOPO_URL_TEMPLATE, coords);
    const osmUrl = buildTileUrl(OSM_URL_TEMPLATE, coords);
    const fakeBlob = new Blob(['png'], { type: 'image/png' });
    let onlyOsmCached = false;
    const fakeCache = {
      match: vi.fn(async (url) => {
        if (!onlyOsmCached && url === topoUrl) {
          return { type: 'cors', blob: async () => fakeBlob };
        }
        if (onlyOsmCached && url === osmUrl) {
          return { type: 'cors', blob: async () => fakeBlob };
        }
        return undefined;
      }),
    };

    const origCaches = window.caches;
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    window.caches = { open: vi.fn(async () => fakeCache) };
    URL.createObjectURL = vi.fn(() => 'blob:same-provider-kartverket');
    URL.revokeObjectURL = vi.fn();

    try {
      const fakeL = createFakeLeafletWithExtend();
      const grayLayer = createCachedTileLayer(
        fakeL,
        KARTVERKET_GRAYSCALE_URL_TEMPLATE,
        { crossOrigin: 'anonymous' },
      );

      // Same leverandør (Kartverket Gråtone -> Kartverket Topo) fungerer framleis
      const tileFromTopo = grayLayer.createTile(coords, vi.fn());
      await new Promise((r) => setTimeout(r, 20));
      expect(tileFromTopo.src).toBe('blob:same-provider-kartverket');

      // Kryssleverandør (Kartverket Gråtone -> OSM) er forbode
      onlyOsmCached = true;
      fakeCache.match.mockClear();
      const tileWithOnlyOsm = grayLayer.createTile(coords, vi.fn());
      await new Promise((r) => setTimeout(r, 20));
      expect(tileWithOnlyOsm.src).toBe(BLANK_TILE_DATA_URL);
      expect(fakeCache.match).not.toHaveBeenCalledWith(osmUrl);

      // Kreditering per aktivt lag
      expect(getBaseLayerAttributionHtml('OpenStreetMap')).toContain('© OpenStreetMap');
      expect(getBaseLayerAttributionHtml('Kartverket Topo')).toContain('© Kartverket');
      expect(getBaseLayerAttributionHtml('Kartverket Gråtone')).toContain('© Kartverket');
      expect(getBaseLayerAttributionHtml('Satellitt')).toContain('Esri');
    } finally {
      window.caches = origCaches;
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
    }
  });

  it('støttar Satellitt-laget frå Esri, lagrar preferansen og fell tilbake til Topo i offline-modus', () => {
    savePreferredBaseLayerName('Satellitt');
    expect(loadPreferredBaseLayerName()).toBe('Satellitt');
    expect(resolveInitialBaseLayerName({ offline: false })).toBe('Satellitt');
    expect(resolveInitialBaseLayerName({ offline: true })).toBe('Kartverket Topo');
    expect(getBaseLayerAttributionHtml('Satellitt')).toContain('Esri');
  });
});
