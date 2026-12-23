import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock localStorage
const store = {};
const localStorageMock = {
  getItem: vi.fn((key) => store[key] ?? null),
  setItem: vi.fn((key, value) => { store[key] = String(value); }),
  removeItem: vi.fn((key) => { delete store[key]; }),
};
vi.stubGlobal('localStorage', localStorageMock);

// Mock fetch
const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

const { searchSpecies, ryddUtdatertArtscache, fetchAoSites, logPageView, loadActivities, createAoSite, fetchAndCachePrivateSites, getCachedPrivateSites, hasFreshPrivateSitesCache, loggInnMedLagretLegitimasjon, oppdaterAoTokensFraRespons } = await import('../../public/js/api.js');

beforeEach(() => {
  Object.keys(store).forEach(k => delete store[k]);
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

// ─── searchSpecies ────────────────────────────────────────────

describe('searchSpecies', () => {
  it('should return empty array for short search term', async () => {
    expect(await searchSpecies('a')).toEqual([]);
    expect(await searchSpecies('')).toEqual([]);
    expect(await searchSpecies(' ')).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('should fetch species from API', async () => {
    const species = [{ taxonName: 'Toppand' }, { taxonName: 'Toppmeis' }];
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve(species),
    });

    const result = await searchSpecies('topp');
    expect(result).toEqual(species);
    expect(fetchMock).toHaveBeenCalledOnce();

    const url = fetchMock.mock.calls[0][0];
    expect(url).toContain('/api/species?search=topp');
    expect(url).toContain('dontIncludeSubSpecies=true');
  });

  it('should include subspecies when flag is set', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve([]),
    });

    await searchSpecies('meis', true);

    const url = fetchMock.mock.calls[0][0];
    expect(url).toContain('dontIncludeSubSpecies=false');
  });

  it('should throw on HTTP error', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500 });

    await expect(searchSpecies('meis')).rejects.toThrow('HTTP 500');
  });

  it('should return empty array for non-array response', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ error: 'noe gikk galt' }),
    });

    const result = await searchSpecies('meis');
    expect(result).toEqual([]);
  });

  it('should trim search term', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve([]),
    });

    await searchSpecies('  meis  ');

    const url = fetchMock.mock.calls[0][0];
    expect(url).toContain('search=meis');
  });

  it('should encode special characters', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve([]),
    });

    await searchSpecies('blå');

    const url = fetchMock.mock.calls[0][0];
    expect(url).toContain('search=bl%C3%A5');
  });

  // ─── Caching ────────────────────────────────────────────────

  it('should cache results in localStorage', async () => {
    const species = [{ taxonName: 'Toppand' }];
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve(species),
    });

    await searchSpecies('topp');

    expect(localStorageMock.setItem).toHaveBeenCalled();
    const setItemCall = localStorageMock.setItem.mock.calls.find(
      c => c[0].startsWith('species_')
    );
    expect(setItemCall).toBeTruthy();

    const cached = JSON.parse(setItemCall[1]);
    expect(cached.data).toEqual(species);
    expect(cached.ts).toBeGreaterThan(0);
  });

  it('should return cached result without fetching', async () => {
    const species = [{ taxonName: 'Blåmeis' }];
    const cacheKey = 'species_blåmeis::nosub';
    store[cacheKey] = JSON.stringify({ data: species, ts: Date.now() });

    const result = await searchSpecies('Blåmeis');

    expect(result).toEqual(species);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('should use case-insensitive cache key', async () => {
    const species = [{ taxonName: 'Blåmeis' }];
    const cacheKey = 'species_blåmeis::nosub';
    store[cacheKey] = JSON.stringify({ data: species, ts: Date.now() });

    // Søk med store bokstaver skal treffe cache
    const result = await searchSpecies('BLÅMEIS');
    expect(result).toEqual(species);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('should separate cache for sub/nosub', async () => {
    const noSub = [{ taxonName: 'Blåmeis' }];
    store['species_meis::nosub'] = JSON.stringify({ data: noSub, ts: Date.now() });

    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve([{ taxonName: 'Blåmeis ssp.' }]),
    });

    // Med subspecies skal IKKE treffe nosub-cache
    const result = await searchSpecies('meis', true);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('should expire cache after TTL', async () => {
    const species = [{ taxonName: 'Gammel' }];
    const expired = Date.now() - (366 * 24 * 60 * 60 * 1000); // Over 1 år
    store['species_meis::nosub'] = JSON.stringify({ data: species, ts: expired });

    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve([{ taxonName: 'Ny' }]),
    });

    const result = await searchSpecies('meis');
    expect(result).toEqual([{ taxonName: 'Ny' }]);
    expect(fetchMock).toHaveBeenCalledOnce();
    // Utgått cache skal fjernes
    expect(localStorageMock.removeItem).toHaveBeenCalledWith('species_meis::nosub');
  });

  it('should handle corrupted cache gracefully', async () => {
    store['species_meis::nosub'] = '{korrupt json!!!';

    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve([{ taxonName: 'Blåmeis' }]),
    });

    const result = await searchSpecies('meis');
    expect(result).toEqual([{ taxonName: 'Blåmeis' }]);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('skal tømma gammal species_-cache éin gong utan å røra andre nøklar', () => {
    store['species_cet::nosub'] = JSON.stringify({ data: [{ taxonName: 'miltbregne' }], ts: Date.now() });
    store['species_11::elg::nosub'] = JSON.stringify({ data: [{ taxonName: 'Elgiva' }], ts: Date.now() });
    store['app_language_v1'] = 'nn';

    Object.defineProperty(localStorageMock, 'length', {
      configurable: true,
      get: () => Object.keys(store).length,
    });
    localStorageMock.key = vi.fn((i) => Object.keys(store)[i] ?? null);

    ryddUtdatertArtscache();

    expect(store['species_cet::nosub']).toBeUndefined();
    expect(store['species_11::elg::nosub']).toBeUndefined();
    expect(store['app_language_v1']).toBe('nn');
    expect(store['kryss_species_cache_v2']).toBe('1');

    // Neste køyring skal ikkje sletta fersk cache
    store['species_cet::nosub'] = JSON.stringify({ data: [{ taxonName: 'cettisanger' }], ts: Date.now() });
    ryddUtdatertArtscache();
    expect(store['species_cet::nosub']).toBeDefined();

    delete localStorageMock.length;
    delete localStorageMock.key;
  });
});

// ─── fetchAoSites ─────────────────────────────────────────────

describe('fetchAoSites', () => {
  it('should fetch sites from API', async () => {
    const sites = [{ name: 'Østensjøvannet', lat: 59.9, lon: 10.8 }];
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ sites }),
    });

    const result = await fetchAoSites(59.9, 10.7);
    expect(result).toEqual(sites);

    const url = fetchMock.mock.calls[0][0];
    expect(url).toContain('/api/ao-sites');
    expect(url).toContain('lat=59.9');
    expect(url).toContain('lon=10.7');
    expect(url).toContain('size=1000');
  });

  it('should use custom size parameter', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ sites: [] }),
    });

    await fetchAoSites(59.9, 10.7, 5000);

    const url = fetchMock.mock.calls[0][0];
    expect(url).toContain('size=5000');
  });

  it('should return empty array on HTTP error', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500 });

    const result = await fetchAoSites(59.9, 10.7);
    expect(result).toEqual([]);
  });

  it('should return empty array for invalid response format', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ error: 'noe gikk galt' }),
    });

    const result = await fetchAoSites(59.9, 10.7);
    expect(result).toEqual([]);
  });

  it('should return empty array for null response', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve(null),
    });

    const result = await fetchAoSites(59.9, 10.7);
    expect(result).toEqual([]);
  });

  it('should filter out sites without valid name', async () => {
    const sites = [
      { name: 'Gyldig', lat: 59.9, lon: 10.8 },
      { name: '', lat: 59.91, lon: 10.81 },
      { name: '   ', lat: 59.92, lon: 10.82 },
      { lat: 59.93, lon: 10.83 },
      null
    ];
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ sites }),
    });

    const result = await fetchAoSites(59.9, 10.7);
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe('Gyldig');
  });

  it('lagrer et rotert logintoken fra en stille revival (korreksjon 6)', async () => {
    // AO gir et logintoken nøyaktig ÉN vellykket stille revival (se
    // docs/ao-token-autentisering.md korreksjon 6) — uten å lagre det roterte
    // tokenet her ville enheten brukt opp sin ene sjanse for godt.
    store.ao_tokens = JSON.stringify({ authCookie: 'gammel-cookie', loginToken: 'gammelt-token', userId: '1' });
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({
        sites: [],
        refreshedAuthCookie: 'ny-cookie',
        refreshedLoginToken: 'nytt-rotert-logintoken',
      }),
    });

    await fetchAoSites(59.9, 10.7);

    const lagret = JSON.parse(store.ao_tokens);
    expect(lagret.authCookie).toBe('ny-cookie');
    expect(lagret.loginToken).toBe('nytt-rotert-logintoken');
  });

  it('sender X-AO3-Cookies i fetchAoSites og fetchAoSitesByBounds slik at serveren bruker AO3 først', async () => {
    const apiMod = await import('../../public/js/api.js');
    store.ao_tokens = JSON.stringify({
      ao3Cookies: { '.AspNetCore.Cookies': 'ao3-sess' },
      ao3UserId: '42',
    });
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ sites: [{ name: 'Myra', lat: 59.9, lon: 10.7 }] }),
    });
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ sites: [{ name: 'Myra', lat: 59.9, lon: 10.7 }] }),
    });

    await fetchAoSites(59.9, 10.7);
    await apiMod.fetchAoSitesByBounds({ north: 60.0, south: 59.8, east: 10.8, west: 10.6 });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const call of fetchMock.mock.calls) {
      const headers = call[1].headers;
      expect(headers['X-AO3-Cookies']).toBeTruthy();
      expect(headers['X-AO-User-Id']).toBe('42');
    }
  });
});

// ─── oppdaterAoTokensFraRespons ────────────────────────────────

describe('oppdaterAoTokensFraRespons', () => {
  beforeEach(() => {
    store.ao_tokens = JSON.stringify({ authCookie: 'gammel-cookie', loginToken: 'gammelt-token', userId: '1' });
  });

  it('oppdaterer begge felt når begge er mottatt', () => {
    const resultat = oppdaterAoTokensFraRespons({ refreshedAuthCookie: 'ny-cookie', refreshedLoginToken: 'nytt-token' });
    expect(resultat.authCookie).toBe('ny-cookie');
    expect(resultat.loginToken).toBe('nytt-token');
    expect(JSON.parse(store.ao_tokens)).toEqual(resultat);
  });

  it('oppdaterer kun logintoken når bare det er mottatt', () => {
    const resultat = oppdaterAoTokensFraRespons({ refreshedLoginToken: 'nytt-token' });
    expect(resultat.authCookie).toBe('gammel-cookie');
    expect(resultat.loginToken).toBe('nytt-token');
  });

  it('gjør ingenting og returnerer null uten noe å oppdatere', () => {
    const resultat = oppdaterAoTokensFraRespons({});
    expect(resultat).toBeNull();
    expect(JSON.parse(store.ao_tokens).loginToken).toBe('gammelt-token');
  });

  it('gjør ingenting for en tom/manglende respons', () => {
    expect(oppdaterAoTokensFraRespons(null)).toBeNull();
    expect(oppdaterAoTokensFraRespons(undefined)).toBeNull();
  });
});

// ─── logPageView ──────────────────────────────────────────────

describe('logPageView', () => {
  it('should POST to /api/logview', () => {
    fetchMock.mockResolvedValueOnce({ ok: true });

    logPageView();

    expect(fetchMock).toHaveBeenCalledWith('/api/logview', { method: 'POST' });
  });

  it('should not throw on network error', () => {
    fetchMock.mockRejectedValueOnce(new Error('Nettverksfeil'));

    // Skal ikke kaste feil
    expect(() => logPageView()).not.toThrow();
  });
});

// ─── loadActivities ───────────────────────────────────────────

describe('loadActivities', () => {
  it('should fetch activities from JSON file', async () => {
    const activities = ['Rastende', 'Flygende', 'Svømmende'];
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve(activities),
    });

    const result = await loadActivities();
    expect(result).toEqual(activities);
    expect(fetchMock).toHaveBeenCalledWith('/data/activities.json');
  });
});

// ─── createAoSite ─────────────────────────────────────────────

describe('createAoSite', () => {
  it('should not call the API when not logged in', async () => {
    const result = await createAoSite('Testplass', 60.1, 5.2, 100);

    expect(result).toEqual({ success: false, message: 'Ikke innlogget på AO' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('should append the new site to the private-sites cache after a successful creation', async () => {
    // Regresjonstest: en helt ny privat lokasjon dukket ikke opp i «Velg
    // lokasjon» før cachen (24t TTL) tilfeldigvis ble tom og fylt på nytt —
    // /api/ao-sites ser aldri private lokasjoner selv. Fikset ved å legge
    // den nye siden rett inn i cachen — ikke ved å refetche fra AO (unngår
    // en read-after-write-avhengighet mot AOs eget API).
    store.ao_tokens = JSON.stringify({ loginToken: 'abc', authCookie: 'xyz' });
    store.ao_private_sites = JSON.stringify({ ts: Date.now(), sites: [{ id: 1, name: 'Gammel plass', lat: 60, lon: 5, acc: 50 }] });

    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ success: true, siteId: 999, siteName: 'Ny plass', message: 'Opprettet' }),
    });

    const result = await createAoSite('Ny plass', 60.1, 5.2, 100);

    expect(result.success).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/ao-create-site');

    const cached = JSON.parse(store.ao_private_sites);
    expect(cached.sites).toEqual([
      { id: 999, name: 'Ny plass', lat: 60.1, lon: 5.2, acc: 100 },
      { id: 1, name: 'Gammel plass', lat: 60, lon: 5, acc: 50 },
    ]);
  });

  it('should not touch the private-sites cache when creation fails', async () => {
    store.ao_tokens = JSON.stringify({ loginToken: 'abc', authCookie: 'xyz' });

    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ success: false, message: 'Navn allerede i bruk' }),
    });

    const result = await createAoSite('Duplikat', 60.1, 5.2, 100);

    expect(result.success).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(store.ao_private_sites).toBeUndefined();
  });
});

// ─── Cache for private lokaliteter: degraderte svar ───────────
//
// En tom liste fra /api/ao-private-sites er tvetydig: «ingen private
// lokaliteter» eller «sesjonen er død» (serveren svarer 200 med tom liste, jf.
// ekstern-API-konvensjonen). Cachen varer 24 timer, og hasFreshPrivateSitesCache()
// hindrer nye forsøk — så et degradert svar låste brukeren ut av sine EGNE
// lokaliteter i et helt døgn, også etter at hun hadde logget inn på nytt.
// Funnet på staging 09.11.2026.

describe('fetchAndCachePrivateSites', () => {
  beforeEach(() => {
    store.ao_tokens = JSON.stringify({ authCookie: 'A', loginToken: '1:t', userId: '1' });
    store.ao_username = 'testbruker';
  });

  it('cacher et ekte tomt svar', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ sites: [] }) });
    await fetchAndCachePrivateSites();
    expect(hasFreshPrivateSitesCache()).toBe(true);
    expect(JSON.parse(store.ao_private_sites).sites).toEqual([]);
  });

  it('cacher IKKE når sesjonen er død', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ sites: [], needsLogin: true }) });
    await fetchAndCachePrivateSites();
    expect(store.ao_private_sites).toBeUndefined();
    expect(hasFreshPrivateSitesCache()).toBe(false);
  });

  it('cacher IKKE et degradert svar etter serverfeil', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ sites: [], degradert: true }) });
    await fetchAndCachePrivateSites();
    expect(store.ao_private_sites).toBeUndefined();
  });

  it('overskriver ikke en god cache med et dødt svar', async () => {
    store.ao_private_sites = JSON.stringify({ ts: Date.now(), sites: [{ id: 7, name: 'Myra' }] });
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ sites: [], needsLogin: true }) });
    await fetchAndCachePrivateSites();
    expect(JSON.parse(store.ao_private_sites).sites).toHaveLength(1);
  });

  it('slipper ikke gjennom et AO2-kartsvar fra en tidligere konto', async () => {
    let sendSvar;
    fetchMock.mockImplementationOnce(() => new Promise(resolve => { sendSvar = resolve; }));
    const kartoppslag = fetchAoSites(60, 5);
    store.ao_username = 'annen@example.org';
    delete store.ao_tokens;
    sendSvar({ ok: true, json: async () => ({
      refreshedAuthCookie: 'gammel-cookie',
      sites: [{ id: 1, name: 'Gammel kontos lokalitet' }],
    }) });
    expect(await kartoppslag).toEqual([]);
    expect(store.ao_tokens).toBeUndefined();
  });
});

describe('loggInnMedLagretLegitimasjon', () => {
  it('ryddar gamalt ao_password og returnerer false utan å lagra passord', async () => {
    store.ao_username = 'testbruker';
    store.ao_password = 'hemmelig';

    expect(await loggInnMedLagretLegitimasjon()).toBe(false);
    expect(store.ao_password).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('hasFreshPrivateSitesCache', () => {
  it('stoler på en full cache i et døgn', () => {
    const femTimer = Date.now() - 5 * 60 * 60 * 1000;
    store.ao_private_sites = JSON.stringify({ ts: femTimer, sites: [{ id: 1, name: 'Myra' }] });
    expect(hasFreshPrivateSitesCache()).toBe(true);
  });

  it('gir en TOM cache kort levetid, så en poisonet cache heler seg selv', () => {
    // En tom cache kan komme fra et degradert svar lagret av en eldre versjon.
    // Varte den et døgn, satt brukeren uten sine egne lokaliteter hele dagen.
    const enTime = Date.now() - 60 * 60 * 1000;
    store.ao_private_sites = JSON.stringify({ ts: enTime, sites: [] });
    expect(hasFreshPrivateSitesCache()).toBe(false);
  });

  it('men en helt fersk tom cache skal ikke gi et nytt kall per panorering', () => {
    // Gjeninnfører ikke ytelsesfeilen fra v1.53.19.
    store.ao_private_sites = JSON.stringify({ ts: Date.now(), sites: [] });
    expect(hasFreshPrivateSitesCache()).toBe(true);
  });

  it('er usann uten cache', () => {
    expect(hasFreshPrivateSitesCache()).toBe(false);
  });
});

describe('AO3-støtte i api.js', () => {
  it('handterer aoAuthHeaders, aoAuthBody og hasActiveAoLogin for både AO2 og AO3', async () => {
    const apiMod = await import('../../public/js/api.js');

    expect(apiMod.hasActiveAoLogin()).toBe(false);

    const ao2Only = { loginToken: 'L', authCookie: 'A' };
    expect(apiMod.aoAuthBody(ao2Only)).toEqual({ loginToken: 'L', authCookie: 'A' });
    expect(apiMod.aoAuthHeaders(ao2Only)).toEqual({
      'X-AO-Login-Token': 'L',
      'X-AO-Auth-Cookie': 'A',
    });

    const ao3Tokens = { ao3Cookies: { session: 'xyz' }, ao3UserId: '17' };
    store.ao_tokens = JSON.stringify(ao3Tokens);
    expect(apiMod.hasActiveAoLogin()).toBe(true);
    expect(apiMod.aoAuthBody(ao3Tokens)).toEqual(ao3Tokens);
    const hdr = apiMod.aoAuthHeaders(ao3Tokens);
    expect(hdr['X-AO-User-Id']).toBe('17');
    expect(hdr['X-AO3-Cookies']).toBeTruthy();

    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ sites: [{ id: 1, name: 'Myra' }], via: 'ao3' }) });
    await apiMod.fetchAndCachePrivateSites();
    expect(apiMod.hasFreshPrivateSitesCache()).toBe(true);
  });

  it('fjernar sletta AO3-lokalitetar (id > 0) men tek vare på usende (id < 0 med newSiteInfo) ved synk', async () => {
    const apiMod = await import('../../public/js/api.js');
    store.ao_tokens = JSON.stringify({ ao3Cookies: { session: 'xyz' }, ao3UserId: '17' });
    const usend = {
      id: -1700000111,
      name: 'Usend stad',
      lat: 60.1,
      lon: 5.2,
      newSiteInfo: { siteName: 'Usend stad', longitude: 5.2, latitude: 60.1, isPolygon: false, polygonCoordinates: null, accuracy: 25 },
    };
    const sletta = { id: 101, name: 'Sletta på AO', lat: 60.2, lon: 5.3 };
    store.ao_private_sites = JSON.stringify({ ts: Date.now(), sites: [usend, sletta] });

    const eventSites = [];
    const onUpdated = (e) => eventSites.push(e.detail.sites);
    window.addEventListener('ao:private-sites-updated', onUpdated);

    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ sites: [{ id: 202, name: 'Ny på AO', lat: 60.3, lon: 5.4 }], via: 'ao3' }),
    });
    const ok = await apiMod.fetchAndCachePrivateSites();
    window.removeEventListener('ao:private-sites-updated', onUpdated);

    expect(ok).toBe(true);
    const cached = apiMod.getCachedPrivateSites();
    expect(cached.map((s) => s.id)).toEqual([-1700000111, 202]);
    expect(eventSites).toHaveLength(1);
    expect(eventSites[0].map((s) => s.id)).toEqual([-1700000111, 202]);
  });
});
