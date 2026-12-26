import { describe, it, expect, beforeEach } from 'vitest';
import { byggEngelskIndeks } from '../../public/js/engelske-artsnavn.js';
import { searchSpecies } from '../../public/js/species-matcher.js';
import { setLanguage } from '../../public/js/i18n.js';
import { speciesDisplayName, activityDisplayName, activityBokmalName, genderDisplayName, genderBokmalName } from '../../public/js/storage.js';

beforeEach(() => {
  localStorage.clear();
  setLanguage('nn');
});

describe('byggEngelskIndeks', () => {
  it('mappar norske namn og underartar til engelske namn (case-insensitivt)', () => {
    const indeks = byggEngelskIndeks([
      {
        norwegian: 'kjøttmeis',
        nameEng: 'Great Tit',
        subspecies: [
          { norwegian: 'nan', nameNob: 'kjøttmeis, underarten major', nameEng: 'Great Tit, subspecies major' },
        ],
      },
      {
        norwegian: 'linerle',
        nameEng: 'White Wagtail',
        subspecies: [
          { norwegian: 'svartryggerle', nameNob: 'svartryggerle', nameEng: 'Pied Wagtail' },
        ],
      },
    ]);

    expect(indeks.get('kjøttmeis')).toBe('Great Tit');
    expect(indeks.get('kjøttmeis, underarten major')).toBe('Great Tit, subspecies major');
    expect(indeks.get('svartryggerle')).toBe('Pied Wagtail');
    expect(indeks.has('nan')).toBe(false);
  });
});

describe('engelsk artssøk og vising', () => {
  const arter = [
    { id: 1, taxonName: 'kjøttmeis', nameNob: 'kjøttmeis', nameNno: 'kjøtmeis', nameEng: 'Great Tit', latinName: 'Parus major', antallFunn: 500000 },
    { id: 2, taxonName: 'rødstrupe', nameNob: 'rødstrupe', nameNno: 'raudstrupe', nameEng: 'European Robin', latinName: 'Erithacus rubecula', antallFunn: 400000 },
    { id: 3, taxonName: 'svarthvit fluesnapper', nameNob: 'svarthvit fluesnapper', nameNno: 'svarthvit flugesnappar', nameEng: 'European Pied Flycatcher', nameEngAlt: 'Pied Flycatcher', latinName: 'Ficedula hypoleuca', antallFunn: 200000 },
  ];

  it('finn art på engelsk namn og britisk alternativt namn, utan å røra taxonName', () => {
    const treff = searchSpecies('great tit', arter, 'en');
    expect(treff[0].taxonName).toBe('kjøttmeis');
    expect(speciesDisplayName(treff[0], 'en')).toBe('Great Tit');

    const altTreff = searchSpecies('pied flycatcher', arter, 'en');
    expect(altTreff[0].taxonName).toBe('svarthvit fluesnapper');
  });

  it('set om aktivitet og kjønn til engelsk og tilbake til kanonisk bokmål', () => {
    setLanguage('en');
    const enAct = activityDisplayName('Stasjonær');
    expect(enAct).toBe('Stationary');
    expect(activityBokmalName(enAct)).toBe('Stasjonær');

    const enGender = genderDisplayName('Hann');
    expect(enGender).toBe('Male');
    expect(genderBokmalName(enGender)).toBe('Hann');
  });
});
