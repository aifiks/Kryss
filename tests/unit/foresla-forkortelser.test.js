import { describe, it, expect, beforeEach } from 'vitest';
import {
  suggestActivityShort,
  isAutoSuggestedShort,
  loadShortMaxLen,
  saveShortMaxLen,
} from '../../public/js/storage.js';

describe('suggestActivityShort – grunnregel', () => {
  it('eitt ord gir alltid 1 bokstav, uansett maks lengd', () => {
    for (const n of [1, 2, 3, 4, 5]) {
      expect(suggestActivityShort('Rastende', n, '22')).toBe('R');
      expect(suggestActivityShort('Rastande', n)).toBe('R');
      expect(suggestActivityShort('Næringssøkende', n, '25')).toBe('N');
    }
  });

  it('fleire ord gir første bokstav frå kvart ord, avkorta til maks lengd', () => {
    expect(suggestActivityShort('Drektig hunn', 3, '80')).toBe('DH');
    expect(suggestActivityShort('Hunn med unge(r)', 3, '85')).toBe('HMU');
    expect(suggestActivityShort('Hunn med unge(r)', 2, '85')).toBe('HM');
    expect(suggestActivityShort('Hunn med unge(r)', 1, '85')).toBe('H');
  });

  it('deler på «/» og ignorerer komma og andre skiljeteikn', () => {
    expect(suggestActivityShort('Sang/spill', 3, '52')).toBe('SS');
    expect(suggestActivityShort('Song/spel', 1, '52')).toBe('S');
    expect(suggestActivityShort('Død - kollisjon med fyr', 5, '71')).toBe('DKMF');
  });
});

describe('suggestActivityShort – spesialreglar', () => {
  it('Trekkande mot <retning> utelèt «mot» og held heile retninga', () => {
    expect(suggestActivityShort('Trekkjande mot SA', 3, '36')).toBe('TSA');
    expect(suggestActivityShort('Trekkende mot SØ', 3, '36')).toBe('TSØ');
    expect(suggestActivityShort('Trekkende mot N', 3, '33')).toBe('TN');
    expect(suggestActivityShort('Trekkende mot NV', 5, '40')).toBe('TNV');
    expect(suggestActivityShort('Trekkjande mot SA', 2, '36')).toBe('TS');
    expect(suggestActivityShort('Trekkjande mot SA', 1, '36')).toBe('T');
  });

  it('Lokkelyd, andre lydar er alltid L', () => {
    for (const n of [1, 2, 3, 4, 5]) {
      expect(suggestActivityShort('Lokkelyd, andre lydar', n, '27')).toBe('L');
      expect(suggestActivityShort('Lokkelyd, øvrige lyder', n, '27')).toBe('L');
    }
  });

  it('Song/spel, ikkje hekking gir SSI ved 3 (avkorta ved 1–2)', () => {
    expect(suggestActivityShort('Song/spel, ikkje hekking', 3, '26')).toBe('SSI');
    expect(suggestActivityShort('Sang/spill, ikke hekking', 3, '26')).toBe('SSI');
    expect(suggestActivityShort('Song/spel, ikkje hekking', 2, '26')).toBe('SS');
    expect(suggestActivityShort('Song/spel, ikkje hekking', 1, '26')).toBe('S');
  });

  it('Revir, ikkje hekking gir RIH ved 3', () => {
    expect(suggestActivityShort('Revir, ikkje hekking', 3, '28')).toBe('RIH');
    expect(suggestActivityShort('Revir, ikke hekking', 3, '28')).toBe('RIH');
  });

  it('Song/spel i hekketid og passande hekkebiotop gir SIH ved 3', () => {
    expect(suggestActivityShort('Song/spel i hekketid og passande hekkebiotop', 3, '19')).toBe('SIH');
    expect(suggestActivityShort('Sang/spill i hekketid og passende hekkebiotop', 3, '19')).toBe('SIH');
    expect(suggestActivityShort('Sang/spill i hekketid og passende hekkebiotop', 2, '19')).toBe('SI');
  });
});

describe('suggestActivityShort – kantar', () => {
  it('tom tekst gir tom streng, og ugyldig maks lengd fell tilbake til 3', () => {
    expect(suggestActivityShort('', 3)).toBe('');
    expect(suggestActivityShort('Revir, ikkje hekking', 'x')).toBe('RIH');
    expect(suggestActivityShort('Revir, ikkje hekking', 99)).toBe('RIH');
  });
});

describe('isAutoSuggestedShort', () => {
  it('tomt felt og tidlegare forslag kan byttast ut, eigne kortnamn ikkje', () => {
    expect(isAutoSuggestedShort('', 'Drektig hunn', '80')).toBe(true);
    expect(isAutoSuggestedShort('DH', 'Drektig hunn', '80')).toBe(true);
    expect(isAutoSuggestedShort('Drek', 'Drektig hunn', '80')).toBe(true); // gammalt forslag
    expect(isAutoSuggestedShort('Gravid', 'Drektig hunn', '80')).toBe(false);
  });
});

describe('maks lengd – lagring', () => {
  beforeEach(() => localStorage.clear());

  it('har 3 som standard, og lagrar val mellom 1 og 5', () => {
    expect(loadShortMaxLen()).toBe(3);
    saveShortMaxLen(5);
    expect(loadShortMaxLen()).toBe(5);
    saveShortMaxLen(9);
    expect(loadShortMaxLen()).toBe(5);
    saveShortMaxLen(1);
    expect(loadShortMaxLen()).toBe(1);
  });
});
