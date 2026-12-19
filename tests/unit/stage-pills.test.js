import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_PLANT_STAGE_PILLS,
  MAX_ACTIVITY_PILLS,
  MAX_ACTIVITY_PILLS_PER_ROW,
  isAutoSuggestedStageShort,
  loadStagePills,
  loadStageRow1Count,
  saveStagePills,
  saveStageRow1Count,
  splitPillsIntoTwoRows,
  suggestStageShort,
} from '../../public/js/storage.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

describe('splitPillsIntoTwoRows', () => {
  it('deler standardliste jamt med eventuell ekstra knapp på Rad 2', () => {
    const [r0, r1] = splitPillsIntoTwoRows([1, 2, 3, 4, 5, 6]);
    expect(r0).toEqual([1, 2, 3]);
    expect(r1).toEqual([4, 5, 6]);

    const [odd0, odd1] = splitPillsIntoTwoRows([1, 2, 3, 4, 5]);
    expect(odd0).toEqual([1, 2]);
    expect(odd1).toEqual([3, 4, 5]);
  });

  it('respekterer customRow1Count og avgrensar til maxPerRow', () => {
    const [r0, r1] = splitPillsIntoTwoRows([1, 2, 3, 4, 5], 1);
    expect(r0).toEqual([1]);
    expect(r1).toEqual([2, 3, 4, 5]);

    const many = Array.from({ length: 18 }, (_, i) => i + 1);
    const [c0, c1] = splitPillsIntoTwoRows(many, 15, MAX_ACTIVITY_PILLS_PER_ROW);
    expect(c0).toHaveLength(10);
    expect(c1).toHaveLength(8);
  });

  it('flyttar overskot over til Rad 2 / Rad 1 når totalen krev det', () => {
    const many = Array.from({ length: 15 }, (_, i) => i + 1);
    const [r0, r1] = splitPillsIntoTwoRows(many, 2, MAX_ACTIVITY_PILLS_PER_ROW);
    expect(r0).toHaveLength(5);
    expect(r1).toHaveLength(10);
  });
});

describe('stage pills storage helpers', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('returnerer standard-livsstadium for karplantar når ingenting er lagra', () => {
    const pills = loadStagePills('1');
    expect(pills).toEqual(DEFAULT_PLANT_STAGE_PILLS);
    expect(pills).toHaveLength(6);
  });

  it('lagrar og lastar livsstadium med kanonisk bokmålsnamn og maks 20', () => {
    saveStagePills(
      [
        { label: 'Bløming', value: '38', short: 'BLO' },
        { label: 'I frukt', value: '40', short: 'FRU' },
      ],
      '1'
    );
    const loaded = loadStagePills('1');
    expect(loaded).toEqual([
      { label: 'Blomstring', value: '38', short: 'BLO' },
      { label: 'I frukt', value: '40', short: 'FRU' },
    ]);

    const tooMany = Array.from({ length: 24 }, (_, i) => ({
      label: `Stadium ${i + 1}`,
      value: String(i + 1),
    }));
    saveStagePills(tooMany, '1');
    expect(loadStagePills('1')).toHaveLength(MAX_ACTIVITY_PILLS);
  });

  it('lagrar og lastar talet på knappar i Rad 1 for livsstadium', () => {
    expect(loadStageRow1Count('1')).toBeNull();
    saveStageRow1Count(2, '1');
    expect(loadStageRow1Count('1')).toBe(2);
    saveStageRow1Count(-5, '1');
    expect(loadStageRow1Count('1')).toBe(0);
  });

  it('foreslår fornuftige kortnamn for livsstadium og kjenner att automatiske forslag', () => {
    expect(suggestStageShort('Blomstring', 3)).toBe('BLO');
    expect(suggestStageShort('Fullt utviklede blad', 3)).toBe('FUB');
    expect(suggestStageShort('I frukt', 3)).toBe('IF');
    expect(isAutoSuggestedStageShort('BLO', 'Blomstring')).toBe(true);
    expect(isAutoSuggestedStageShort('', 'Blomstring')).toBe(true);
    expect(isAutoSuggestedStageShort('XYZ', 'Blomstring')).toBe(false);
  });
});

describe('aktivitetsknappar.html two-row & stage mode structure', () => {
  it('har to vertikale rad-seksjonar, ingen manuell lagre-knapp og støtte for livsstadium', () => {
    const html = fs.readFileSync(path.resolve(__dirname, '../../public/aktivitetsknappar.html'), 'utf-8');
    expect(html).toContain('id="pills-row-1-list"');
    expect(html).toContain('id="pills-row-2-list"');
    expect(html).toContain('id="add-activity-pill"');
    expect(html).toContain('id="add-pill-row-2"');
    expect(html).toContain('id="pills-mode-seg"');
    expect(html).toContain('data-pills-mode="stadium"');
    expect(html).toContain('id="pills-saved-indicator"');
    expect(html).not.toContain('id="save-activity-pills"');
    expect(html).toContain('flex-direction: column');
    expect(html).toContain('splitPillsIntoTwoRows');
    expect(html).toContain('loadStagePills');
    expect(html).toContain('saveStagePills');
  });
});
