import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';
import { setNetworkMode, syncNetworkModeToServiceWorker } from '../../public/js/offline-db.js';
import { handleDirectSend } from '../../public/js/export-operations.js';

const source = readFileSync(resolve(__dirname, '../../public/sw.js'), 'utf8');
let cachesMock;
function worker(fetchMock = vi.fn()) {
  const handlers = {};
  const context = vm.createContext({
    self: { addEventListener: (name, fn) => { handlers[name] = fn; }, location: { origin: 'https://example.test' }, skipWaiting: vi.fn(), clients: { claim: vi.fn() } },
    caches: cachesMock, Response, Headers, URL, fetch: fetchMock,
  });
  vm.runInContext(source, context);
  return { context, handlers };
}

beforeEach(() => {
  localStorage.clear();
  const stores = new Map();
  cachesMock = {
    open: async (name) => {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name);
      return {
        put: async (key, value) => store.set(key.url || key, value.clone()),
        match: async (key) => store.get(key.url || key)?.clone(),
        keys: async () => [...store.keys()].map((u) => new Request(u)),
        delete: async (key) => store.delete(key.url || key),
      };
    },
    keys: async () => [...stores.keys()],
    delete: async name => stores.delete(name),
  };
  vi.stubGlobal('caches', cachesMock);
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('er gyldig JavaScript og installerer appskallet', async () => {
  const { handlers, context } = worker(vi.fn(async () => new Response('ressurs')));
  let installing;
  handlers.install({ waitUntil: promise => { installing = promise; } });
  await installing;
  expect(context.self.skipWaiting).toHaveBeenCalled();
  const cache = await cachesMock.open(vm.runInContext('CACHE_NAME', context));
  expect(await cache.match('/index.html')).toBeDefined();
  expect(await cache.match('/js/offline-db.js')).toBeDefined();
  expect(await cache.match('/img/vipe-logo.png')).toBeDefined();
  expect(await cache.match('/img/kryss-vipe-farge.png')).toBeDefined();
});

it.each(['hybrid', 'online'])('gjenbruker eksakte versjoner av appfiler i %s', async mode => {
  await syncNetworkModeToServiceWorker(mode);
  const fetchMock = vi.fn(async () => new Response('fra nett'));
  const { context } = worker(fetchMock);
  const cache = await cachesMock.open(vm.runInContext('CACHE_NAME', context));
  for (const path of ['/js/main.js', '/style.css']) {
    const current = new Request(`https://example.test${path}?v=0.26.0`);
    await cache.put(current, new Response('aktiv versjon'));
    await cache.put(`https://example.test${path}`, new Response('uversjonert'));
    expect(await (await context.handleAppShellFetch(current)).text()).toBe('aktiv versjon');
  }
  expect(fetchMock).not.toHaveBeenCalled();

  const next = new Request('https://example.test/js/main.js?v=0.26.1');
  expect(await (await context.handleAppShellFetch(next)).text()).toBe('fra nett');
  expect(fetchMock).toHaveBeenCalledWith(next, { cache: 'no-cache' });
  expect(await (await context.handleAppShellFetch(next)).text()).toBe('fra nett');
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('revaliderer HTML og uversjonerte appfiler også ved cachetreff', async () => {
  const fetchMock = vi.fn(async () => new Response('fra nett'));
  const { context } = worker(fetchMock);
  const cache = await cachesMock.open(vm.runInContext('CACHE_NAME', context));
  for (const path of ['/index.html?v=0.26.0', '/js/main.js']) {
    const request = new Request(`https://example.test${path}`);
    await cache.put(request, new Response('fra cache'));
    expect(await (await context.handleAppShellFetch(request)).text()).toBe('fra nett');
    expect(fetchMock).toHaveBeenCalledWith(request, { cache: 'no-cache' });
  }
});

it('revaliderer versjonerte JS-filer på dev- og preview-verter selv ved cachetreff', async () => {
  const fetchMock = vi.fn(async () => new Response('fersk fra server'));
  const { context } = worker(fetchMock);
  const cache = await cachesMock.open(vm.runInContext('CACHE_NAME', context));
  for (const origin of ['http://localhost:3000', 'https://ais-dev-abc.run.app']) {
    const request = new Request(`${origin}/js/i18n/nn.js?v=0.26.0`);
    await cache.put(request, new Response('gammel i cache'));
    expect(await (await context.handleAppShellFetch(request)).text()).toBe('fersk fra server');
  }
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it.each(['nettverksbrudd', 'HTTP-feil'])('beholder gammel offline-cache hvis appskallet ikke kan oppdateres: %s', async (scenario) => {
  const oldCache = await cachesMock.open('kryss-v194');
  await oldCache.put('/index.html', new Response('gammelt fungerende appskall'));
  const { handlers, context } = worker(vi.fn(async asset => {
    if (asset === '/js/main.js') {
      if (scenario === 'HTTP-feil') return new Response('utilgjengelig', { status: 503 });
      throw new TypeError('Nettverket er brutt');
    }
    return new Response('ny ressurs');
  }));
  let installing;
  handlers.install({ waitUntil: promise => { installing = promise; } });
  await expect(installing).rejects.toThrow('appskallet er ufullstendig');
  expect(context.self.skipWaiting).not.toHaveBeenCalled();
  expect(await cachesMock.keys()).toContain('kryss-v194');
  expect(await cachesMock.keys()).not.toContain(vm.runInContext('CACHE_NAME', context));
  expect(await (await oldCache.match('/index.html')).text()).toBe('gammelt fungerende appskall');
});

it('kan oppdatere appskallet selv om en ekstern kartressurs feiler', async () => {
  const { handlers, context } = worker(vi.fn(async asset => {
    if (asset.startsWith('https://')) throw new TypeError('CDN utilgjengelig');
    return new Response('ny ressurs');
  }));
  let installing;
  handlers.install({ waitUntil: promise => { installing = promise; } });
  await installing;
  expect(context.self.skipWaiting).toHaveBeenCalled();
});

it('gjenoppretter valgt offline-modus fra cachen når workeren starter på nytt', async () => {
  await syncNetworkModeToServiceWorker('offline');
  const { context } = worker();
  const response = await context.handleApiFetch(new Request('https://example.test/api/species'));
  expect(response.status).toBe(503);
  expect(context.fetch).not.toHaveBeenCalled();
});

it('tillater bare de to bekreftede POST-kallene, og lar annen trafikk være blokkert', async () => {
  await syncNetworkModeToServiceWorker('offline');
  const fetchMock = vi.fn(async () => new Response('{}'));
  const { context } = worker(fetchMock);
  for (const path of ['/api/ao-login', '/api/ao-import-stream']) {
    expect((await context.handleApiFetch(new Request(`https://example.test${path}`, { method: 'POST', headers: { 'X-Allow-Offline-Network': '1' } }))).status).toBe(200);
  }
  for (const [path, options] of [
    ['/api/ao-login', { method: 'POST' }],
    ['/api/ao-login', { headers: { 'X-Allow-Offline-Network': '1' } }],
    ['/api/ao-import', { method: 'POST', headers: { 'X-Allow-Offline-Network': '1' } }],
  ]) {
    expect((await context.handleApiFetch(new Request(`https://example.test${path}`, options))).status).toBe(503);
  }
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it('kan fullføre en bekreftet innsending uten å oppheve offline-modus', async () => {
  vi.useFakeTimers();
  setNetworkMode('offline');
  await syncNetworkModeToServiceWorker('offline');
  localStorage.setItem('ao_username', 'testbruker');
  localStorage.setItem('ao_tokens', JSON.stringify({ loginToken: 'test', authCookie: 'test' }));
  const network = vi.fn(async request => request.url.endsWith('/api/ao-login')
    ? new Response(JSON.stringify({ success: true, loginToken: 'test', authCookie: 'test' }))
    : new Response('data: {"phase":"done","success":true,"count":1}\n\n'));
  const { context } = worker(network);
  vi.spyOn(globalThis, 'fetch').mockImplementation((url, options) => context.handleApiFetch(new Request(`https://example.test${url}`, options)));
  const dom = { aoDirectBtn: document.createElement('button'), aoDirectStatus: document.createElement('div') };
  const callbacks = { doRenderObservations: vi.fn(), saveState: vi.fn() };
  const observations = [{ species: { taxonName: 'Testart' }, timestamp: '2026-01-01T10:00:00' }];
  const sending = handleDirectSend(observations, dom, callbacks);
  expect(network).not.toHaveBeenCalled();
  document.getElementById('offline-send-tillat').click();
  await sending;
  expect(dom.aoDirectStatus.textContent).toContain('1 observasjon sendt til AO');
  expect(observations[0].sentTs).toBeTruthy();
  expect(network).toHaveBeenCalledTimes(1);
  expect(localStorage.getItem('network_mode_v1')).toBe('offline');
});

it('forhåndslagrer hvert eksterne markørikon kartet bruker, så de vises offline', () => {
  // Bare forhåndslagrede ressurser overlever en ny versjon: activate sletter alle
  // andre cacher. Lokalitetspinnene (grønn, mørkegrønn, gul) tegnes nå som inline
  // SVG (data:image/svg+xml) og fungerer alltid offline, mens eventuelle eksterne
  // PNG-markører (f.eks. rød nål + skygge ved oppretting av ny lokalitet) må ligge
  // i STATIC_ASSETS.
  const mapFiles = ['map.js', 'kart-visning.js', 'funn-kart.js', 'felt-layout.js'];
  const mapSources = mapFiles.map(f => readFileSync(resolve(__dirname, `../../public/js/${f}`), 'utf8')).join('\n');
  const farger = new Set([
    ...[...mapSources.matchAll(/markerColor = '(\w+)'/g)].map(m => m[1]),
    ...[...mapSources.matchAll(/marker-icon-2x-(\w+)\.png/g)].map(m => m[1]),
  ]);
  expect(farger.size).toBeGreaterThanOrEqual(1);
  for (const farge of farger) {
    expect(source, `marker-icon-2x-${farge}.png mangler i STATIC_ASSETS`).toContain(`marker-icon-2x-${farge}.png'`);
  }
  if (mapSources.includes('marker-shadow.png')) {
    expect(source, 'marker-shadow.png mangler i STATIC_ASSETS').toContain("marker-shadow.png'");
  }
  expect(mapSources).toContain('data:image/svg+xml;charset=UTF-8');
});

it('forhåndslagrer hver modul map.js importerer, ellers dør kartet offline', () => {
  // ES-modul-import er alt-eller-ingenting: feiler ÉN import, evalueres aldri
  // resten av map.js, og kartet blir blankt — nettopp i offline-bruken.
  // `activate` sletter alle cacher som ikke er CACHE_NAME, så en modul som bare
  // ligger i en runtime-cache er borte etter neste versjonsbump.
  const mapSource = readFileSync(resolve(__dirname, '../../public/js/map.js'), 'utf8');
  const moduler = [...mapSource.matchAll(/from\s+'\.\/([\w-]+\.js)/g)].map(m => m[1]);
  expect(moduler.length).toBeGreaterThan(3);
  for (const modul of new Set(moduler)) {
    expect(source, `/js/${modul} mangler i STATIC_ASSETS`).toContain(`'/js/${modul}'`);
  }
});

it('omgår versjonert cache og skriver ikke tilbake når request.cache er reload', async () => {
  await syncNetworkModeToServiceWorker('online');
  const fetchMock = vi.fn(async () => new Response('helt fersk'));
  const { context } = worker(fetchMock);
  const cache = await cachesMock.open(vm.runInContext('CACHE_NAME', context));
  const cachedReq = new Request('https://example.test/js/main.js?v=0.26.0');
  await cache.put(cachedReq, new Response('gammel i cache'));

  const reloadReq = new Request('https://example.test/js/main.js?v=0.26.0', { cache: 'reload' });
  const resp = await context.handleAppShellFetch(reloadReq);
  expect(await resp.text()).toBe('helt fersk');
  expect(fetchMock).toHaveBeenCalledWith(reloadReq, { cache: 'reload' });
  // Skal ikke ha overskrevet eller beholdt den gamle kopien ved reload — neste vanlige henting uten cache-slett ville ellers sett gammel
  expect(await (await cache.match(cachedReq)).text()).toBe('gammel i cache');
});

it('sletter app-cacher ved FORCE_CLEAR_CACHES men beholder kartfliser', async () => {
  const { handlers, context } = worker(vi.fn(async () => new Response('ok')));
  const appCache = await cachesMock.open(vm.runInContext('CACHE_NAME', context));
  await appCache.put('/index.html', new Response('gammel html'));
  const tileCache = await cachesMock.open(vm.runInContext('MAP_TILE_CACHE_NAME', context));
  await tileCache.put('https://tiles.test/1/1/1.png', new Response('flis'));

  let ferdig;
  const replyPort = { postMessage: vi.fn() };
  handlers.message({
    data: { type: 'FORCE_CLEAR_CACHES' },
    ports: [replyPort],
    waitUntil: (p) => { ferdig = p; },
  });
  await ferdig;

  const keys = await cachesMock.keys();
  expect(keys).not.toContain(vm.runInContext('CACHE_NAME', context));
  expect(keys).toContain(vm.runInContext('MAP_TILE_CACHE_NAME', context));
  expect(replyPort.postMessage).toHaveBeenCalledWith({ ok: true });
});

it('cachar aldri admin-stiar (/s/), delingslenkjer (/d/) eller /og-bilde/ i app-shell-cachen', () => {
  const { context } = worker();
  expect(context.isAppShellRequest(new Request('https://example.test/index.html'))).toBe(true);
  expect(context.isAppShellRequest(new Request('https://example.test/s/hemmelig'))).toBe(false);
  expect(context.isAppShellRequest(new Request('https://example.test/s/hemmelig/tilbakemeldinger'))).toBe(false);
  expect(context.isAppShellRequest(new Request('https://example.test/d/abc123'))).toBe(false);
  expect(context.isAppShellRequest(new Request('https://example.test/og-bilde/abc123.png'))).toBe(false);
  expect(context.isAppShellRequest(new Request('https://example.test/api/health'))).toBe(false);
});

it.each(['hybrid', 'online'])('revaliderer alltid i18n-filer mot nettverket i %s på produksjonsvert', async (mode) => {
  await syncNetworkModeToServiceWorker(mode);
  const fetchMock = vi.fn(async (req) => new Response(`fersk:${new URL(req.url).pathname}`));
  const { context } = worker(fetchMock);
  const cache = await cachesMock.open(vm.runInContext('CACHE_NAME', context));

  for (const [path, query] of [
    ['/js/i18n.js', '?v=0.26.0'],
    ['/js/i18n/nb.js', '?v=0.15.1'],
    ['/js/i18n/nn.js', '?v=0.15.1'],
  ]) {
    const req = new Request(`https://example.test${path}${query}`);
    await cache.put(req, new Response('gammal i cache'));
    await cache.put(path, new Response('gammal uversjonert'));

    const resp = await context.handleAppShellFetch(req);
    expect(await resp.text()).toBe(`fersk:${path}`);
    expect(fetchMock).toHaveBeenCalledWith(req, { cache: 'no-cache' });
    expect(await (await cache.match(req)).text()).toBe(`fersk:${path}`);
    expect(await (await cache.match(path)).text()).toBe(`fersk:${path}`);
  }
});

it('brukar cacha i18n-ordbok utan nettverkskall i offline-modus', async () => {
  await syncNetworkModeToServiceWorker('offline');
  const fetchMock = vi.fn(async () => new Response('skal ikkje kallast'));
  const { context } = worker(fetchMock);
  const cache = await cachesMock.open(vm.runInContext('CACHE_NAME', context));
  const req = new Request('https://example.test/js/i18n/nn.js?v=0.17.1');
  await cache.put(req, new Response('lagra offline-ordbok'));

  const resp = await context.handleAppShellFetch(req);
  expect(await resp.text()).toBe('lagra offline-ordbok');
  expect(fetchMock).not.toHaveBeenCalled();
});

it('cache-bustar i18n-ressursar ved installasjon og lagrar under reine stiar', async () => {
  const fetchMock = vi.fn(async () => new Response('fersk i18n'));
  const { handlers, context } = worker(fetchMock);
  const cacheName = vm.runInContext('CACHE_NAME', context);

  let installing;
  handlers.install({ waitUntil: (promise) => { installing = promise; } });
  await installing;

  const fetchedUrls = fetchMock.mock.calls.map(([arg]) => String(arg));
  expect(fetchedUrls).toContain(`/js/i18n.js?_sw=${encodeURIComponent(cacheName)}`);
  expect(fetchedUrls).toContain(`/js/i18n/nb.js?_sw=${encodeURIComponent(cacheName)}`);
  expect(fetchedUrls).toContain(`/js/i18n/nn.js?_sw=${encodeURIComponent(cacheName)}`);

  const cache = await cachesMock.open(cacheName);
  expect(await (await cache.match('/js/i18n.js')).text()).toBe('fersk i18n');
  expect(await (await cache.match('/js/i18n/nb.js')).text()).toBe('fersk i18n');
  expect(await (await cache.match('/js/i18n/nn.js')).text()).toBe('fersk i18n');
});

function workerWithTimers(fetchMock) {
  const handlers = {};
  const context = vm.createContext({
    self: { addEventListener: (name, fn) => { handlers[name] = fn; }, location: { origin: 'https://example.test' }, skipWaiting: vi.fn(), clients: { claim: vi.fn() } },
    caches: cachesMock,
    Response,
    URL,
    fetch: fetchMock,
    AbortController,
    setTimeout,
    clearTimeout,
  });
  vm.runInContext(source, context);
  return { context, handlers };
}

it('avbryt hengande kartflisførespurnad med timeout i hybrid-modus og returnerer 504', async () => {
  vi.useFakeTimers();
  await syncNetworkModeToServiceWorker('hybrid');
  const fetchMock = vi.fn((_req, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
  }));
  const { context } = workerWithTimers(fetchMock);

  const pending = context.handleMapTileFetch(new Request('https://cache.kartverket.no/v1/wmts/1.0.0/topo/default/webmercator/15/9512/16856.png'));
  await vi.advanceTimersByTimeAsync(5000);
  const resp = await pending;
  expect(resp.status).toBe(504);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('avbryt hengande kartflisførespurnad med timeout i online-modus og fell tilbake til cachen', async () => {
  vi.useFakeTimers();
  await syncNetworkModeToServiceWorker('online');
  const tileUrl = 'https://cache.kartverket.no/v1/wmts/1.0.0/topo/default/webmercator/15/9512/16856.png';
  const tileCache = await cachesMock.open('kryss-kartverket-tiles-v1');
  await tileCache.put(tileUrl, new Response('cacha kartflis', { status: 200 }));

  const fetchMock = vi.fn((_req, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
  }));
  const { context } = workerWithTimers(fetchMock);

  const pending = context.handleMapTileFetch(new Request(tileUrl));
  await vi.advanceTimersByTimeAsync(5000);
  const resp = await pending;
  expect(await resp.text()).toBe('cacha kartflis');
});

it('avbryt hengande app-shell-førespurnad med timeout i online-modus og fell tilbake til cachen', async () => {
  vi.useFakeTimers();
  await syncNetworkModeToServiceWorker('online');
  const req = new Request('https://example.test/js/main.js');
  const fetchMock = vi.fn((_req, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
  }));
  const { context } = workerWithTimers(fetchMock);
  const appCache = await cachesMock.open(vm.runInContext('CACHE_NAME', context));
  await appCache.put(req, new Response('cacha appfil', { status: 200 }));

  const pending = context.handleAppShellFetch(req);
  await vi.advanceTimersByTimeAsync(6000);
  const resp = await pending;
  expect(await resp.text()).toBe('cacha appfil');
});

it('held kartfliser strengt Cache-Only i offline-modus utan nettverkskall', async () => {
  await syncNetworkModeToServiceWorker('offline');
  const fetchMock = vi.fn(async () => new Response('skal ikkje kallast'));
  const { context } = workerWithTimers(fetchMock);

  const resp = await context.handleMapTileFetch(new Request('https://cache.kartverket.no/v1/wmts/1.0.0/topo/default/webmercator/15/1/1.png'));
  expect(resp.status).toBe(504);
  expect(fetchMock).not.toHaveBeenCalled();
});

it('leverer /data/* direkte frå cache med Stale-While-Revalidate i hybrid-modus', async () => {
  await syncNetworkModeToServiceWorker('hybrid');
  const req = new Request('https://example.test/data/norske_arter.json');
  let resolveNet = null;
  const fetchMock = vi.fn(() => new Promise((resolve) => { resolveNet = resolve; }));
  const { context } = workerWithTimers(fetchMock);
  const appCache = await cachesMock.open(vm.runInContext('CACHE_NAME', context));
  await appCache.put(req, new Response('["cacha-art"]', { status: 200 }));

  // Skal svara med ein gong utan å venta på nettverket
  const resp = await context.handleAppShellFetch(req);
  expect(await resp.text()).toBe('["cacha-art"]');
  expect(fetchMock).toHaveBeenCalledTimes(1);

  // Når bakgrunnsoppdateringa kjem fram, blir cachen fornya
  resolveNet(new Response('["ny-art"]', { status: 200 }));
  await new Promise((resolve) => setTimeout(resolve, 0));
  const updated = await appCache.match(req);
  expect(await updated.text()).toBe('["ny-art"]');
});

it('fell tilbake til cache etter 1,5 s i hybrid-modus når app-shell heng i felt', async () => {
  vi.useFakeTimers();
  await syncNetworkModeToServiceWorker('hybrid');
  const req = new Request('https://example.test/js/main.js');
  const fetchMock = vi.fn((_req, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
  }));
  const { context } = workerWithTimers(fetchMock);
  const appCache = await cachesMock.open(vm.runInContext('CACHE_NAME', context));
  await appCache.put(req, new Response('cacha main', { status: 200 }));

  const pending = context.handleAppShellFetch(req);
  await vi.advanceTimersByTimeAsync(1600);
  const resp = await pending;
  expect(await resp.text()).toBe('cacha main');
});

it('opnar /map.html (med query) offline sjølv om cachen har Vary: Accept-Encoding', async () => {
  await syncNetworkModeToServiceWorker('offline');
  const seenOpts = [];
  const baseOpen = cachesMock.open;
  cachesMock.open = async (name) => {
    const store = await baseOpen(name);
    const origMatch = store.match;
    return {
      ...store,
      match: async (key, opts) => {
        seenOpts.push({ key: typeof key === 'string' ? key : key?.url, opts });
        // Simuler nettlesaren si Vary-sjekk: avvis oppslag utan ignoreVary når lagra svar har Vary
        const hit = await origMatch(key, opts);
        if (hit && hit.headers.get('Vary') && !(opts && opts.ignoreVary)) {
          return undefined;
        }
        return hit;
      },
    };
  };

  const fetchMock = vi.fn(async () => { throw new TypeError('Offline'); });
  const { context } = worker(fetchMock);
  const appCache = await cachesMock.open(vm.runInContext('CACHE_NAME', context));
  await appCache.put('/map.html', new Response('<!doctype html><title>Kart</title>', {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8', Vary: 'Accept-Encoding' },
  }));

  const navReq = {
    url: 'https://example.test/map.html?mode=private&returnTo=%2Fartsobservasjoner.html',
    method: 'GET',
    mode: 'navigate',
    cache: 'default',
  };
  const resp = await context.handleAppShellFetch(navReq);
  expect(resp.status).toBe(200);
  expect(await resp.text()).toContain('<title>Kart</title>');
  expect(fetchMock).not.toHaveBeenCalled();
  expect(seenOpts.some((c) => c.key === '/map.html' && c.opts?.ignoreVary && c.opts?.ignoreSearch)).toBe(true);
});

it('fjernar redirected-flagget frå cacha navigasjonssvar for /map.html så Chromium ikkje gir ERR_FAILED', async () => {
  await syncNetworkModeToServiceWorker('offline');
  const fetchMock = vi.fn(async () => { throw new TypeError('Offline'); });
  const { context } = worker(fetchMock);
  const appCache = await cachesMock.open(vm.runInContext('CACHE_NAME', context));
  const rawResp = new Response('<!doctype html><title>Kart</title>', {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Encoding': 'gzip' },
  });
  Object.defineProperty(rawResp, 'redirected', { value: true });
  const makeRedirectedClone = () => {
    const c = rawResp.clone();
    Object.defineProperty(c, 'redirected', { value: true });
    const origClone = c.clone.bind(c);
    c.clone = () => {
      const c2 = origClone();
      Object.defineProperty(c2, 'redirected', { value: true });
      return c2;
    };
    return c;
  };
  await appCache.put('/map.html', { clone: makeRedirectedClone });

  const navReq = {
    url: 'https://example.test/map.html',
    method: 'GET',
    mode: 'navigate',
    cache: 'default',
  };
  const resp = await context.handleAppShellFetch(navReq);
  expect(resp.redirected).toBe(false);
  expect(resp.headers.get('content-encoding')).toBeNull();
  expect(resp.status).toBe(200);
  expect(await resp.text()).toContain('<title>Kart</title>');
});

it('fell tilbake til cacha /map.html i hybrid-modus når nettverket feilar', async () => {
  await syncNetworkModeToServiceWorker('hybrid');
  const fetchMock = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
  const { context } = worker(fetchMock);
  const appCache = await cachesMock.open(vm.runInContext('CACHE_NAME', context));
  await appCache.put('/map.html', new Response('<!doctype html><title>Kart offline</title>', {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8', Vary: 'Accept-Encoding' },
  }));

  const navReq = {
    url: 'https://example.test/map.html?mode=funn',
    method: 'GET',
    mode: 'navigate',
    cache: 'default',
  };
  const resp = await context.handleAppShellFetch(navReq);
  expect(resp.status).toBe(200);
  expect(await resp.text()).toContain('Kart offline');
});

it('lagrar passive panoreringsfliser i eigen cache og skriv ikkje inn i nedlasta feltcache', async () => {
  await syncNetworkModeToServiceWorker('hybrid');
  const tileUrl = 'https://cache.kartverket.no/v1/wmts/1.0.0/topo/default/webmercator/15/9512/16856.png';
  const fetchMock = vi.fn(async () => new Response('kartflis', { status: 200 }));
  const { context } = workerWithTimers(fetchMock);

  const resp = await context.handleMapTileFetch(new Request(tileUrl));
  expect(resp.status).toBe(200);

  const passiveCache = await cachesMock.open(vm.runInContext('PASSIVE_TILE_CACHE_NAME', context));
  const areaCache = await cachesMock.open(vm.runInContext('MAP_TILE_CACHE_NAME', context));
  expect(await passiveCache.match(tileUrl)).toBeDefined();
  expect(await areaCache.match(tileUrl)).toBeUndefined();
});

it('hoppar over passiv cache-skriving ved cache: no-store (ingen dobbel cache.put ved områdenedlasting)', async () => {
  await syncNetworkModeToServiceWorker('online');
  const tileUrl = 'https://cache.kartverket.no/v1/wmts/1.0.0/topo/default/webmercator/15/9512/16857.png';
  const fetchMock = vi.fn(async () => new Response('nedlasta-flis', { status: 200 }));
  const { context } = workerWithTimers(fetchMock);

  const req = { url: tileUrl, method: 'GET', cache: 'no-store' };
  const resp = await context.handleMapTileFetch(req);
  expect(resp.status).toBe(200);

  const passiveCache = await cachesMock.open(vm.runInContext('PASSIVE_TILE_CACHE_NAME', context));
  expect(await passiveCache.match(tileUrl)).toBeUndefined();
});

it('avgrensar passiv kartcache med LRU-grense utan å røra nedlasta feltområde', async () => {
  const { context } = workerWithTimers(vi.fn());
  const passiveName = vm.runInContext('PASSIVE_TILE_CACHE_NAME', context);
  const areaName = vm.runInContext('MAP_TILE_CACHE_NAME', context);
  const passiveCache = await cachesMock.open(passiveName);
  const areaCache = await cachesMock.open(areaName);

  await areaCache.put('https://cache.kartverket.no/v1/wmts/1.0.0/topo/default/webmercator/12/1/1.png', new Response('felt'));
  for (let i = 0; i < 6; i++) {
    await passiveCache.put(`https://cache.kartverket.no/v1/wmts/1.0.0/topo/default/webmercator/15/1/${i}.png`, new Response(`t${i}`));
  }

  await context.trimPassiveTileCache(passiveCache, 3);
  const remaining = (await passiveCache.keys()).map((r) => r.url);
  expect(remaining).toHaveLength(3);
  expect(remaining[0]).toContain('/3.png');
  expect(remaining[2]).toContain('/5.png');
  expect(await areaCache.match('https://cache.kartverket.no/v1/wmts/1.0.0/topo/default/webmercator/12/1/1.png')).toBeDefined();
});

it('handterer QuotaExceededError i passiv kartcache reint utan å bryta kartvisinga', async () => {
  await syncNetworkModeToServiceWorker('hybrid');
  const tileUrl = 'https://cache.kartverket.no/v1/wmts/1.0.0/topo/default/webmercator/15/9512/16859.png';
  const origOpen = cachesMock.open;
  cachesMock.open = async (name) => {
    const store = await origOpen(name);
    if (name === 'kryss-passive-tiles-v1') {
      return {
        ...store,
        put: async () => { throw new DOMException('Quota exceeded', 'QuotaExceededError'); },
      };
    }
    return store;
  };
  const fetchMock = vi.fn(async () => new Response('ok-flis', { status: 200 }));
  const { context } = workerWithTimers(fetchMock);

  const resp = await context.handleMapTileFetch(new Request(tileUrl));
  expect(resp.status).toBe(200);
  expect(await resp.text()).toBe('ok-flis');
});

it('dupliserer ikkje feltfliser frå kryss-kartverket-tiles-v1 inn i passiv cache i online-modus', async () => {
  await syncNetworkModeToServiceWorker('online');
  const tileUrl = 'https://cache.kartverket.no/v1/wmts/1.0.0/topo/default/webmercator/15/9512/16860.png';
  const { context } = workerWithTimers(vi.fn(async () => new Response('fersk-flis', { status: 200 })));

  const areaCache = await cachesMock.open(vm.runInContext('MAP_TILE_CACHE_NAME', context));
  const passiveCache = await cachesMock.open(vm.runInContext('PASSIVE_TILE_CACHE_NAME', context));
  await areaCache.put(tileUrl, new Response('nedlasta-feltflis', { status: 200 }));

  const resp = await context.handleMapTileFetch(new Request(tileUrl));
  expect(resp.status).toBe(200);
  expect(await passiveCache.match(tileUrl)).toBeUndefined();
});

it('matchTileCaches slettar eller overskriv aldri ei passivt cacha flis ved lesetreff (trygg FIFO)', async () => {
  const { context } = workerWithTimers(vi.fn());
  const tileUrl = 'https://cache.kartverket.no/v1/wmts/1.0.0/topo/default/webmercator/15/9512/16861.png';
  const deleteSpy = vi.fn();
  const putSpy = vi.fn();
  const fakePassiveCache = {
    match: vi.fn(async () => new Response('passiv-ok', { status: 200 })),
    delete: deleteSpy,
    put: putSpy,
  };

  const hit = await context.matchTileCaches(null, fakePassiveCache, tileUrl);
  expect(hit).toBeTruthy();
  expect(await hit.text()).toBe('passiv-ok');
  expect(deleteSpy).not.toHaveBeenCalled();
  expect(putSpy).not.toHaveBeenCalled();
});

it('serialiserer parallelle kall til trimPassiveTileCache() så keys()/delete() ikkje køyrer i munnen på kvarandre', async () => {
  const { context } = workerWithTimers(vi.fn());
  let concurrentKeysCalls = 0;
  let maxConcurrentKeysCalls = 0;
  const entries = Array.from({ length: 10 }, (_, i) => ({ url: `https://cache.kartverket.no/t/${i}.png` }));

  const fakePassiveCache = {
    keys: vi.fn(async () => {
      concurrentKeysCalls += 1;
      maxConcurrentKeysCalls = Math.max(maxConcurrentKeysCalls, concurrentKeysCalls);
      await new Promise((r) => setTimeout(r, 10));
      concurrentKeysCalls -= 1;
      return [...entries];
    }),
    delete: vi.fn(async (req) => {
      const idx = entries.findIndex((e) => e.url === req.url);
      if (idx >= 0) entries.splice(idx, 1);
      return true;
    }),
  };

  await Promise.all([
    context.trimPassiveTileCache(fakePassiveCache, 4),
    context.trimPassiveTileCache(fakePassiveCache, 4),
    context.trimPassiveTileCache(fakePassiveCache, 4),
    context.trimPassiveTileCache(fakePassiveCache, 4),
  ]);

  expect(maxConcurrentKeysCalls).toBe(1);
  expect(entries).toHaveLength(4);
});

it('brukar romslegare timeout på navigasjon (3500 ms) enn andre app-filer (1500 ms) i hybrid-modus', async () => {
  await syncNetworkModeToServiceWorker('hybrid');
  const timeoutValues = [];
  const fetchMock = vi.fn(async () => new Response('fersk html'));
  const handlers = {};
  const context = vm.createContext({
    self: { addEventListener: (name, fn) => { handlers[name] = fn; }, location: { origin: 'https://example.test' }, skipWaiting: vi.fn(), clients: { claim: vi.fn() } },
    caches: cachesMock, Response, Headers, URL, fetch: fetchMock, AbortController,
    setTimeout: (fn, ms) => { timeoutValues.push(ms); return setTimeout(fn, ms); },
    clearTimeout,
  });
  vm.runInContext(source, context);

  const navReq = new Request('https://example.test/', { headers: { Accept: 'text/html' } });
  await context.handleAppShellFetch(navReq);
  expect(timeoutValues[0]).toBe(3500);

  const assetReq = new Request('https://example.test/js/main.js');
  await context.handleAppShellFetch(assetReq);
  expect(timeoutValues[1]).toBe(1500);
});

it('handterer ?_fresh= med cache: reload, full timeout og oppdaterer cacha / og /index.html i hybrid-modus', async () => {
  await syncNetworkModeToServiceWorker('hybrid');
  const timeoutValues = [];
  const fetchMock = vi.fn(async () => new Response('heilt ny forside'));
  const context = vm.createContext({
    self: { addEventListener: () => {}, location: { origin: 'https://example.test' }, skipWaiting: vi.fn(), clients: { claim: vi.fn() } },
    caches: cachesMock, Response, Headers, URL, fetch: fetchMock, AbortController,
    setTimeout: (fn, ms) => { timeoutValues.push(ms); return setTimeout(fn, ms); },
    clearTimeout,
  });
  vm.runInContext(source, context);

  const cache = await cachesMock.open(vm.runInContext('CACHE_NAME', context));
  await cache.put('/', new Response('gammal forside'));
  await cache.put('/index.html', new Response('gammal index'));

  const freshReq = new Request('https://example.test/?_fresh=nyttaar');
  const resp = await context.handleAppShellFetch(freshReq);
  expect(await resp.text()).toBe('heilt ny forside');
  expect(fetchMock).toHaveBeenCalledWith(freshReq, expect.objectContaining({ cache: 'reload' }));
  expect(timeoutValues[0]).toBe(5500);
  expect(await (await cache.match('/')).text()).toBe('heilt ny forside');
  expect(await (await cache.match('/index.html')).text()).toBe('heilt ny forside');
});

it('held ?_fresh= strengt cache-only i offline-modus', async () => {
  await syncNetworkModeToServiceWorker('offline');
  const fetchMock = vi.fn(async () => new Response('skal ikkje hentast'));
  const { context } = worker(fetchMock);
  const cache = await cachesMock.open(vm.runInContext('CACHE_NAME', context));
  await cache.put('/', new Response('lokal index'));

  const resp = await context.handleAppShellFetch(new Request('https://example.test/?_fresh=nyttaar'));
  expect(await resp.text()).toBe('lokal index');
  expect(fetchMock).not.toHaveBeenCalled();
});


