import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const testSpecies = [
  {
    id: 4547,
    taxonId: 4547,
    norwegian: 'rødvingetrost',
    nameNob: 'rødvingetrost',
    nynorsk: 'raudvengtrast',
    nameNno: 'raudvengtrast',
    latin: 'Turdus iliacus',
    latinName: 'Turdus iliacus',
    subspecies: [
      {
        id: 4548,
        taxonId: 4548,
        parentId: 4547,
        isSub: true,
        norwegian: 'rødvingetrost, underarten coburni',
        nameNob: 'rødvingetrost, underarten coburni',
        nynorsk: 'raudvengtrast, underarten coburni',
        nameNno: 'raudvengtrast, underarten coburni',
        latin: 'T. i. coburni',
        latinName: 'Turdus iliacus coburni',
      },
    ],
  },
  {
    id: 4617,
    taxonId: 4617,
    norwegian: 'løvsanger',
    nameNob: 'løvsanger',
    nynorsk: 'lauvsongar',
    nameNno: 'lauvsongar',
    latin: 'Phylloscopus trochilus',
    latinName: 'Phylloscopus trochilus',
    subspecies: [],
  },
  {
    id: 4600,
    taxonId: 4600,
    norwegian: 'kjøttmeis',
    nameNob: 'kjøttmeis',
    nynorsk: 'kjøtmeis',
    nameNno: 'kjøtmeis',
    latin: 'Parus major',
    latinName: 'Parus major',
    subspecies: [],
  },
];

const store = {};
const localStorageMock = {
  getItem: vi.fn((key) => store[key] ?? null),
  setItem: vi.fn((key, value) => { store[key] = String(value); }),
  removeItem: vi.fn((key) => { delete store[key]; }),
};
vi.stubGlobal('localStorage', localStorageMock);

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

let setLanguage;
let visSentArtNavn;
let berikFunnMedArtsnavn;
let initSendtHandlinger;
let openShareDialog;

beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  Object.keys(store).forEach((k) => delete store[k]);
  document.body.innerHTML = '';

  fetchMock.mockImplementation(async (url) => {
    if (String(url).includes('norske_arter.json')) {
      return { ok: true, json: async () => testSpecies };
    }
    if (String(url).includes('activities.json')) {
      return { ok: true, json: async () => [{ value: '23', label: 'Stasjonær' }] };
    }
    if (String(url).includes('/api/ao-delete-sighting')) {
      return { ok: true, json: async () => ({ ok: true, verified: true }) };
    }
    return { ok: true, json: async () => ({ ok: true }) };
  });

  const i18nMod = await import('../../public/js/i18n.js');
  setLanguage = i18nMod.setLanguage;

  const handMod = await import('../../public/js/sendt-handlinger.js');
  visSentArtNavn = handMod.visSentArtNavn;
  berikFunnMedArtsnavn = handMod.berikFunnMedArtsnavn;
  initSendtHandlinger = handMod.initSendtHandlinger;

  const shareMod = await import('../../public/js/share.js');
  openShareDialog = shareMod.openShareDialog;
});

describe('Tidligere sendt — artsnavn på nynorsk og bokmål', () => {
  it('beriker AO-funn med nynorske arts- og underartsnavn uten å endre kanonisk taxonName', async () => {
    const sightings = [
      { sightingId: 1, taxonName: 'løvsanger', scientificName: 'Phylloscopus trochilus' },
      { sightingId: 2, taxonName: 'rødvingetrost, underarten coburni', scientificName: 'Turdus iliacus coburni' },
      { sightingId: 3, taxonName: 'elg', scientificName: 'Alces alces' }, // Ikke i fuglelisten -> faller tilbake
    ];

    const endret = await berikFunnMedArtsnavn(sightings);
    expect(endret).toBe(true);

    // Kanonisk bokmål skal aldri overskrives
    expect(sightings[0].taxonName).toBe('løvsanger');
    expect(sightings[1].taxonName).toBe('rødvingetrost, underarten coburni');

    // Henter /data/norske_arter.json kun én gang på tvers av hele lista
    const speciesFetches = fetchMock.mock.calls.filter(([u]) => String(u).includes('norske_arter.json'));
    expect(speciesFetches).toHaveLength(1);

    setLanguage('nn');
    expect(visSentArtNavn(sightings[0])).toBe('lauvsongar');
    expect(visSentArtNavn(sightings[1])).toBe('raudvengtrast, underarten coburni');
    expect(visSentArtNavn(sightings[2])).toBe('elg');

    setLanguage('nb');
    expect(visSentArtNavn(sightings[0])).toBe('løvsanger');
    expect(visSentArtNavn(sightings[1])).toBe('rødvingetrost, underarten coburni');
  });

  it('oversetter dedikerte underarter og lokal logg med forhåndslagret nynorsk', async () => {
    setLanguage('nn');
    expect(visSentArtNavn({ taxonName: 'sørlig gulerle' })).toBe('sørleg gulerle');
    expect(visSentArtNavn({ taxonName: 'kjøttmeis', nynorsk: 'kjøtmeis' })).toBe('kjøtmeis');

    // Eldre lokal oppføring uten lagret nynorsk berikes fra lokal artsliste
    const legacySpecies = { taxonName: 'kjøttmeis', scientificName: 'Parus major' };
    await berikFunnMedArtsnavn([legacySpecies]);
    expect(visSentArtNavn(legacySpecies)).toBe('kjøtmeis');
    setLanguage('nb');
    expect(visSentArtNavn(legacySpecies)).toBe('kjøttmeis');
  });

  it('tåler at lokal artsliste ikke kan hentes og beholder bokmål som fallback', async () => {
    fetchMock.mockRejectedValueOnce(new Error('Offline'));
    const sightings = [{ sightingId: 10, taxonName: 'kråke', scientificName: 'Corvus cornix' }];

    const endret = await berikFunnMedArtsnavn(sightings);
    expect(endret).toBe(false);
    expect(sightings[0].nynorsk).toBeUndefined();
    setLanguage('nn');
    expect(visSentArtNavn(sightings[0])).toBe('kråke');
  });
});

describe('sendt-handlinger.js — nynorsk artsnavn og UI-tekst', () => {
  it('viser nynorsk artsnavn i slett-dialog, bekreftelse og resultatrad når språk er nn', async () => {
    setLanguage('nn');
    // JSDOM støtter ikke showModal/close som standard på HTMLDialogElement
    if (!HTMLDialogElement.prototype.showModal) {
      HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
    }
    if (!HTMLDialogElement.prototype.close) {
      HTMLDialogElement.prototype.close = function close() { this.open = false; };
    }
    vi.stubGlobal('confirm', vi.fn(() => true));

    const funn = {
      sightingId: 42,
      taxonName: 'løvsanger',
      scientificName: 'Phylloscopus trochilus',
      quantity: '3',
      isReporter: true,
      canRemoveSelf: false,
    };
    await berikFunnMedArtsnavn([funn]);

    const handlinger = initSendtHandlinger({
      hentTokens: () => ({ loginToken: 'tok', authCookie: 'cook' }),
      onEndring: vi.fn(),
      onFjernet: vi.fn(),
      erOpptatt: () => false,
    });

    const trigger = document.createElement('button');
    document.body.appendChild(trigger);
    await handlinger.slettFunn(funn, { tittel: 'Hiskjo · 2026-06-01' }, trigger);

    expect(document.querySelector('#gm-tittel').textContent).toBe('Slett lauvsongar');
    expect(document.querySelector('#gm-omfang').textContent).toContain('3 lauvsongar');
    expect(document.querySelector('label[for="gm-medobs-modus"]').textContent).toBe('Korleis?');
    expect(document.querySelector('#gm-medobs-modus option[value="add"]').textContent).toBe('Legg til dei valde');

    document.querySelector('#gm-utfor').click();
    await vi.waitFor(() => {
      const okBtn = document.getElementById('sendt-danger-confirm-dialog-ok-btn');
      expect(okBtn).not.toBeNull();
    });
    document.getElementById('sendt-danger-confirm-dialog-ok-btn').click();
    await vi.waitFor(() => {
      expect(document.querySelector('#gm-resultater li')).not.toBeNull();
    });
    expect(document.querySelector('#gm-resultater li').textContent).toContain('3 lauvsongar');
  });
});

describe('share.js — nynorsk artsnavn i delingsdialogen', () => {
  it('viser nynorsk artsnavn i forhåndsvisningen når språk er nn', () => {
    setLanguage('nn');
    openShareDialog([
      {
        species: { taxonName: 'løvsanger', nynorsk: 'lauvsongar' },
        count: 4,
        placeName: 'Melkevika',
        timestamp: '2026-06-01T08:30:00',
      },
    ]);
    const listText = document.querySelector('#share-list').textContent;
    expect(listText).toContain('4 lauvsongar');
    expect(listText).not.toContain('løvsanger');
  });
});

describe('sendt.html — bruker visSentArtNavn i visning', () => {
  it('renderer ikke rå funn.taxonName eller o.species.taxonName i sendt.html', () => {
    const html = readFileSync(resolve(process.cwd(), 'public/sendt.html'), 'utf8');
    expect(html).not.toMatch(/\$\{tekst\(funn\.taxonName\)\}/);
    expect(html).not.toMatch(/const navn = \(o\.species && o\.species\.taxonName\)/);
    expect(html).toContain('visSentArtNavn(');
    expect(html).toContain('berikFunnMedArtsnavn(');
  });

  it('har felt for dato, klokkeslett og lokalitet i Endra funn og skjuler Attende-knappen når modalen er open', async () => {
    const html = readFileSync(resolve(process.cwd(), 'public/sendt.html'), 'utf8');
    expect(html).toContain('id="em-dato"');
    expect(html).toContain('id="em-tid-fra"');
    expect(html).toContain('id="em-tid-til"');
    expect(html).toContain('id="em-sted"');
    expect(html).toContain('id="em-sted-bytt"');
    expect(html).toContain('em-modal-apen');
    expect(html).toMatch(/body\.felt-side\.em-modal-apen\s+\.felt-side-nav/);
    expect(html).toMatch(/\.felt-side-nav\s*\{\s*display:\s*none\s*!important;/);

    const { default: nn } = await import('../../public/js/i18n/nn.js');
    const { default: nb } = await import('../../public/js/i18n/nb.js');
    const nyeNoklar = [
      'sendt.change_site',
      'sendt.pick_site_from_list',
      'sendt.em_date_label',
      'sendt.em_site_label',
      'sendt.em_site_search_placeholder',
      'sendt.em_was_site',
      'sendt.em_invalid_date',
      'sendt.em_future_date',
      'sendt.em_fixed_fields',
      'sendt_actions.time_from',
      'sendt_actions.time_to',
      'sendt_actions.invalid_time',
    ];
    for (const key of nyeNoklar) {
      expect(nn[key], `manglar ${key} i nn.js`).toBeTruthy();
      expect(nb[key], `manglar ${key} i nb.js`).toBeTruthy();
    }
  });
});

