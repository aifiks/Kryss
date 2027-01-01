import { beforeEach, afterEach, it, expect, vi } from 'vitest';

let rarity;
let dom;
const date = '2026-06-01';
const state = (taxonId) => ({ selectedSpecies: { taxonId }, currentPlaceId: 200, observations: [] });

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.setSystemTime(new Date(`${date}T12:00:00`));
  localStorage.clear();
  localStorage.setItem('ao_tokens', JSON.stringify({ loginToken: 'test' }));
  rarity = await import('../../public/js/rarity.js');
  dom = Object.fromEntries(['rarityWarning', 'rarityWarningHeader', 'rarityWarningBody'].map(key => [key, document.createElement('div')]));
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); });

it('skiller observasjonsdatoer og ignorerer gamle udaterte cachetreff', () => {
  rarity.setCachedRarity(100, 200, date, '12,34', { Header: 'Juni' });
  expect(rarity.getCachedRarity(100, 200, date).warning.Header).toBe('Juni');
  expect(rarity.getCachedRarity(100, 200, '2026-11-01')).toBeNull();
  localStorage.setItem('ao_rarity_cache_v1', JSON.stringify({ 'site:200::100': { warning: null, ts: Date.now() } }));
  expect(rarity.getCachedRarity(100, 200, date)).toBeNull();
});

it('følger appens modus: hybrid bruker datert cache, online oppdaterer og offline bruker ikke nett', async () => {
  rarity.setCachedRarity(100, 200, date, '12,34', { Header: 'Cachet' });
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: async () => ({ warning: null, areas: '12,34' }) });
  localStorage.setItem('network_mode_v1', 'hybrid');
  rarity.checkRarity(state(100), dom);
  await vi.advanceTimersByTimeAsync(500);
  expect(fetchSpy).not.toHaveBeenCalled();
  expect(dom.rarityWarningHeader.textContent).toBe('Cachet');
  localStorage.setItem('network_mode_v1', 'online');
  rarity.checkRarity(state(100), dom);
  await vi.advanceTimersByTimeAsync(500);
  expect(fetchSpy).toHaveBeenCalledTimes(1);
  localStorage.setItem('network_mode_v1', 'offline');
  rarity.checkRarity(state(101), dom);
  await vi.advanceTimersByTimeAsync(500);
  expect(fetchSpy).toHaveBeenCalledTimes(1);
});

it('henter nytt svar når observasjonsdatoen endres', async () => {
  rarity.setCachedRarity(100, 200, date, '12,34', { Header: 'Juni' });
  vi.setSystemTime(new Date('2026-11-01T12:00:00'));
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: async () => ({ warning: null }) });
  rarity.checkRarity(state(100), dom);
  await vi.advanceTimersByTimeAsync(500);
  expect(fetchSpy).toHaveBeenCalledWith(expect.stringContaining('date=2026-11-01'), expect.anything());
});

it('forkaster forsinket svar for A etter bytte til cachet B', async () => {
  let complete;
  vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise(resolve => { complete = resolve; }));
  rarity.checkRarity(state(301), dom);
  await vi.advanceTimersByTimeAsync(500);
  rarity.setCachedRarity(302, 200, date, '12,34', { Header: 'Art B' });
  rarity.checkRarity(state(302), dom);
  complete({ ok: true, json: async () => ({ warning: { Header: 'Art A' }, areas: '12,34' }) });
  await vi.advanceTimersByTimeAsync(1);
  expect(dom.rarityWarningHeader.textContent).toBe('Art B');
});

it('starter ikke kølagt nettverksjobb etter overgang til offline', async () => {
  let complete;
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise(resolve => { complete = resolve; }));
  rarity.checkRarity(state(401), dom);
  await vi.advanceTimersByTimeAsync(500);
  rarity.checkRarity(state(402), dom);
  await vi.advanceTimersByTimeAsync(500);
  localStorage.setItem('network_mode_v1', 'offline');
  complete({ ok: true, json: async () => ({ warning: null }) });
  await vi.advanceTimersByTimeAsync(1);
  expect(fetchSpy).toHaveBeenCalledTimes(1);
});

it('støtter AO3-sesjon og header/body med både stor og liten forbokstav', async () => {
  localStorage.setItem('ao_tokens', JSON.stringify({ ao3Cookies: { s: 'ok' }, ao3UserId: '17' }));
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
    ok: true,
    json: async () => ({ warning: { header: 'Sjelden i AO3', body: 'Krev bilde' }, via: 'ao3' }),
  });
  rarity.checkRarity(state(501), dom);
  await vi.advanceTimersByTimeAsync(500);
  expect(fetchSpy).toHaveBeenCalledTimes(1);
  expect(fetchSpy.mock.calls[0][1].headers['X-AO3-Cookies']).toBeTruthy();
  expect(dom.rarityWarningHeader.textContent).toBe('Sjelden i AO3');
  expect(dom.rarityWarningBody.textContent).toBe('Krev bilde');
});

it('viser også blått varsel for sparsame arter (information) frå AO', async () => {
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
    ok: true,
    json: async () => ({ warning: null, information: { Header: 'Sparsom art', Body: 'Vintergjest' } }),
  });
  rarity.checkRarity(state(502), dom);
  await vi.advanceTimersByTimeAsync(500);
  expect(fetchSpy).toHaveBeenCalledTimes(1);
  expect(dom.rarityWarning.style.display).toBe('');
  expect(dom.rarityWarning.dataset.rarityLevel).toBe('info');
  expect(dom.rarityWarning.classList.contains('is-info')).toBe(true);
  expect(dom.rarityWarningHeader.textContent).toBe('Sparsom art');
});

it('slår opp AO-taxonId for underart utan taxonId (sibirgransongar -> 4461) ved online sjekk', async () => {
  const { setHordalandRulesForTest } = await import('../../public/js/hordaland-rules.js');
  setHordalandRulesForTest({
    '4461': { name: 'gransanger, underarten tristis', sci: 'Phylloscopus collybita tristis', rules: [{ state: 'Meget sjelden (11-100)', warning: '30' }] },
  });
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
    ok: true,
    json: async () => ({ warning: { Header: 'Sjelden underart', Body: 'LRSK' } }),
  });
  rarity.checkRarity({
    selectedSpecies: { norwegian: 'sibirgransanger', latinName: 'Phylloscopus collybita tristis', parentId: 4458, isSub: true },
    currentPlaceId: 200,
    observations: [],
  }, dom);
  await vi.advanceTimersByTimeAsync(500);
  expect(fetchSpy).toHaveBeenCalledWith(expect.stringContaining('taxonId=4461'), expect.anything());
  expect(dom.rarityWarningHeader.textContent).toBe('Sjelden underart');
  setHordalandRulesForTest(null);
});

it('viser «Funn skjermes» som blå info-melding og ikkje warning-varsel, også frå gammal cache', async () => {
  localStorage.setItem('ao_rarity_cache_v1', JSON.stringify({
    [`site:200::3853::${date}`]: {
      warning: { Header: 'Funn skjermes', Body: 'Sensitiv art i hekketida' },
      information: null,
      ts: Date.now(),
    },
  }));
  localStorage.setItem('network_mode_v1', 'hybrid');

  const cached = rarity.getCachedRarity(3853, 200, date);
  expect(cached.warning).toBeNull();
  expect(cached.information).toEqual({ Header: 'Funn skjermes', Body: 'Sensitiv art i hekketida' });

  rarity.checkRarity(state(3853), dom);
  await vi.advanceTimersByTimeAsync(500);
  expect(dom.rarityWarning.style.display).toBe('');
  expect(dom.rarityWarning.dataset.rarityLevel).toBe('info');
  expect(dom.rarityWarning.classList.contains('is-info')).toBe(true);
  expect(dom.rarityWarningHeader.textContent).toBe('Funn skjermes');
});

it('beheld warning-nivå når art både er ekte gul-trekant-art og har «Funn skjermes»', async () => {
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
    ok: true,
    json: async () => ({
      warning: { Header: 'Ekstremt sjelden', Body: 'Krev LRSK-dokumentasjon' },
      information: { Header: 'Funn skjermes', Body: 'Hekkelokalitet blir skjerma' },
    }),
  });

  rarity.checkRarity(state(3901), dom);
  await vi.advanceTimersByTimeAsync(500);
  expect(fetchSpy).toHaveBeenCalledTimes(1);
  expect(dom.rarityWarning.dataset.rarityLevel).toBe('warning');
  expect(dom.rarityWarning.classList.contains('is-info')).toBe(false);
  expect(dom.rarityWarningHeader.textContent).toBe('Ekstremt sjelden');
  expect(dom.rarityWarningBody.textContent).toContain('Krev LRSK-dokumentasjon');
  expect(dom.rarityWarningBody.textContent).toContain('Funn skjermes');
});

it('viser lokalt Hordaland-varsel utan /api/ao-rarity-kall når brukaren er uinnlogga i hybrid/online-modus', async () => {
  localStorage.removeItem('ao_tokens');
  localStorage.setItem('network_mode_v1', 'hybrid');
  const { setHordalandRulesForTest } = await import('../../public/js/hordaland-rules.js');
  setHordalandRulesForTest({
    '4476': {
      name: 'rødtoppfuglekonge',
      sci: 'Regulus ignicapilla',
      rules: [{ state: 'Meget sjelden (11-100)', warning: '30', committee: 'LRSK', evidence: 'Beskrivelse' }],
    },
  });
  const fetchSpy = vi.spyOn(globalThis, 'fetch');

  rarity.checkRarity({
    selectedSpeciesGroup: '8',
    selectedSpecies: { taxonId: 4476, taxonName: 'Rødtoppfuglekonge' },
    currentPlaceId: 7209,
    currentPlaceCoords: { lat: 59.79, lon: 5.18, municipality: 'Bømlo', county: 'Vestland' },
    observations: [],
  }, dom);
  await vi.advanceTimersByTimeAsync(500);

  expect(fetchSpy).not.toHaveBeenCalled();
  expect(dom.rarityWarning.style.display).toBe('');
  expect(dom.rarityWarning.classList.contains('is-suppressed-by-nyttaar')).toBe(false);
  expect(dom.rarityWarningHeader.textContent).toContain('LRSK');
  setHordalandRulesForTest(null);
});

it('undertrykkjer LRSK/NSKF visuelt når nyttårskryss-varsel er aktivt, men lagrar cache og beheld innhald', async () => {
  document.body.classList.add('nyttaar-mode-active');
  const nyttaarAlert = document.createElement('div');
  nyttaarAlert.id = 'nyttaar-species-alert';
  nyttaarAlert.style.display = 'flex';
  document.body.appendChild(nyttaarAlert);

  vi.spyOn(globalThis, 'fetch').mockResolvedValue({
    ok: true,
    json: async () => ({
      warning: { Header: 'Meget sjelden', Body: 'LRSK · Beskrivelse' },
      areas: 'Hordaland',
    }),
  });

  rarity.checkRarity(state(4476), dom);
  await vi.advanceTimersByTimeAsync(500);

  // Cache er lagra for «Tidlegare sende», og style.display + tekst står att for obs.rarityWarning
  expect(rarity.getCachedRarity(4476, 200, date)?.warning?.Header).toBe('Meget sjelden');
  expect(dom.rarityWarning.style.display).toBe('');
  expect(dom.rarityWarningHeader.textContent).toBe('Meget sjelden');
  expect(dom.rarityWarning.classList.contains('is-suppressed-by-nyttaar')).toBe(true);

  // Når nyttårskryss-modus blir skrudd av, blir undertrykkinga fjerna
  document.body.classList.remove('nyttaar-mode-active');
  nyttaarAlert.style.display = 'none';
  rarity.syncRaritySuppressionForNyttaar(dom.rarityWarning);
  expect(dom.rarityWarning.classList.contains('is-suppressed-by-nyttaar')).toBe(false);

  nyttaarAlert.remove();
});

