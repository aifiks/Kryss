import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { filtrerMineArter } from '../../public/js/mine-arter-filter.js';

const ROOT = path.resolve(__dirname, '../..');

const EKSEMPEL = [
  { taxonId: 4600, navn: 'Kjøttmeis', nameNob: 'Kjøttmeis', nameNno: 'Kjøtmeis', latin: 'Parus major', dato: '2026-06-10' },
  { taxonId: 4617, navn: 'Løvsanger', nameNob: 'Løvsanger', nameNno: 'Lauvsongar', latin: 'Phylloscopus trochilus', dato: '2026-05-01' },
  { taxonId: 4373, navn: 'Blåmeis', nameNob: 'Blåmeis', nameNno: 'Blåmeis', latin: 'Cyanistes caeruleus', dato: '2026-04-12' },
];

describe('filtrerMineArter', () => {
  it('returnerer heile lista ved tomt søk eller berre mellomrom', () => {
    expect(filtrerMineArter(EKSEMPEL, '')).toHaveLength(3);
    expect(filtrerMineArter(EKSEMPEL, '   ')).toHaveLength(3);
    expect(filtrerMineArter(EKSEMPEL, null)).toHaveLength(3);
  });

  it('filtrerer utan omsyn til store/små bokstavar på nynorsk, bokmål og latin', () => {
    expect(filtrerMineArter(EKSEMPEL, 'MEIS').map((a) => a.taxonId)).toEqual([4600, 4373]);
    expect(filtrerMineArter(EKSEMPEL, 'kjøtmeis').map((a) => a.taxonId)).toEqual([4600]);
    expect(filtrerMineArter(EKSEMPEL, 'løvsanger').map((a) => a.taxonId)).toEqual([4617]);
    expect(filtrerMineArter(EKSEMPEL, 'cyanistes').map((a) => a.taxonId)).toEqual([4373]);
  });

  it('støttar eigendefinert visingsnamn-funksjon og returnerer tom liste ved null treff', () => {
    const res = filtrerMineArter(EKSEMPEL, 'lauv', (a) => a.nameNno);
    expect(res.map((a) => a.taxonId)).toEqual([4617]);
    expect(filtrerMineArter(EKSEMPEL, 'pingvin')).toEqual([]);
  });
});

describe('mine-arter.html søkjeboks', () => {
  it('har søkjefelt med tommelvenleg storleik, 16px skrift og tilkopla filtrering', () => {
    const html = fs.readFileSync(path.join(ROOT, 'public/mine-arter.html'), 'utf-8');
    expect(html).toContain('id="sok"');
    expect(html).toContain('id="sok-tom"');
    expect(html).toContain('font-size: 16px');
    expect(html).toContain('min-height: 44px');
    expect(html).toContain('filtrerMineArter');
  });
});
