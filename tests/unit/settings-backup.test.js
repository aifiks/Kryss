import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  SETTINGS_BACKUP_TYPE,
  MAX_SETTINGS_BACKUP_BYTES,
  buildSettingsBackupPayload,
  exportSettingsBackupJson,
  parseAndValidateSettingsBackup,
  applySettingsBackup,
} from '../../public/js/settings-backup.js';
import {
  loadActivityPills,
  loadActivityRow1Count,
  loadStagePills,
  loadStageRow1Count,
  loadShortMaxLen,
  loadRoundTime5,
  loadAllowUnknownCount,
  loadAoSearchRadius,
  loadLocationSortMode,
  loadAoDirectAutoClear,
  loadMedobs,
  saveActivityPills,
  saveActivityRow1Count,
  saveStagePills,
  saveStageRow1Count,
  saveShortMaxLen,
  saveRoundTime5,
  saveAllowUnknownCount,
  saveAoSearchRadius,
  saveLocationSortMode,
  saveAoDirectAutoClear,
  saveMedobs,
} from '../../public/js/storage.js';
import { getLanguage, setLanguage } from '../../public/js/i18n.js';
import {
  VISIBLE_SPECIES_GROUPS_KEY,
  MULTI_SELECT_SPECIES_GROUPS_KEY,
  CHECKED_SPECIES_GROUPS_KEY,
  ORDER_SPECIES_GROUPS_KEY,
} from '../../public/js/species-group-prefs.js';
import {
  SPEECH_LEARNING_PAIRS_KEY,
  getLocalLearnedPairs,
  recordLearnedSpeciesPair,
} from '../../public/js/speech-learning.js';
import { MAP_BASELAYER_STORAGE_KEY } from '../../public/js/map-tiles.js';

describe('Tryggingskopi av appinnstillingar (settings-backup.js)', () => {
  beforeEach(() => {
    localStorage.clear();
    document.body.className = '';
    delete document.body.dataset.hand;
    delete document.documentElement.dataset.hand;
    delete document.documentElement.dataset.textSize;
    document.documentElement.style.removeProperty('--text-size-offset');
    delete window.__kryssPalette;
    delete window.__syncThemeColor;
    delete window.__applyTextSize;
  });

  it('eksporterer alle inkluderte innstillingsgrupper og held sensitive/einingsspesifikke nøklar utanfor', () => {
    // 1, 2, 7, 8, 9: Utsjånad og grep
    setLanguage('nb');
    localStorage.setItem('ao_theme', 'dark');
    localStorage.setItem('ao_hand_v1', 'left');
    localStorage.setItem('ao_text_size_v1', '3');
    localStorage.setItem('ao_color_palette_v1', JSON.stringify({
      preset: 'forest',
      lightPreset: 'forest',
      darkPreset: 'forest',
      light: { canvas: '#f2f4f0', accent: '#166534' },
      dark: { canvas: '#0f1310', accent: '#34d399' },
    }));

    // 10: Tommeltastatur
    localStorage.setItem('ao_thumb_kb_v2', 'off');
    localStorage.setItem('ao_thumb_kb_size_v1', JSON.stringify({ widthPct: 72, heightPx: 240 }));

    // 4: Artsgrupper
    localStorage.setItem(VISIBLE_SPECIES_GROUPS_KEY, JSON.stringify(['8', '11', '1']));
    localStorage.setItem(ORDER_SPECIES_GROUPS_KEY, JSON.stringify(['11', '8', '1']));
    localStorage.setItem(MULTI_SELECT_SPECIES_GROUPS_KEY, '1');
    localStorage.setItem(CHECKED_SPECIES_GROUPS_KEY, JSON.stringify(['8', '11']));

    // 5: Aktivitets- og livsstadium-snøggknappar (inkl. 0 knappar på éi gruppe)
    saveShortMaxLen(4);
    saveActivityPills([
      { label: 'Stasjonær', value: '23', short: 'ST' },
      { label: 'Syngende', value: '26', short: 'SYNG' },
    ], '8');
    saveActivityRow1Count(1, '8');
    saveActivityPills([], '11'); // 0 knappar skal òg bevarast
    saveActivityRow1Count(0, '11');
    saveActivityPills([{ label: 'Næringssøkende', value: '25', short: 'N' }], '7');
    saveStagePills([{ label: 'Blomstring', value: '38', short: 'BL' }], '1');
    saveStageRow1Count(1, '1');

    // 11: Feltregistrering og kart
    saveRoundTime5(true);
    saveAllowUnknownCount(true);
    localStorage.setItem('showPrivateSitesOnMap', '1');
    localStorage.setItem('forceOfflineSpecies', '1');
    localStorage.setItem('taleKommandoer_v1', '0');
    localStorage.setItem(MAP_BASELAYER_STORAGE_KEY, 'Kartverket Topo');
    localStorage.setItem('mapShowLabels_v1', 'uten-linjer');
    saveAoSearchRadius(2000);
    saveLocationSortMode('standard');
    saveAoDirectAutoClear(true);

    // 6: Tale-tekstpar
    const savedPair1 = recordLearnedSpeciesPair({
      rawText: 'harde ørn',
      species: { name: 'Havørn', nameNno: 'Havørn', speciesGroupId: '8' },
      taxonGroup: '8',
    });
    expect(savedPair1.saved).toBe(true);

    // 13: Medobservatørar (active: true skal ikkje eksporterast)
    saveMedobs([
      { name: 'Kari Nordmann', alias: 'karin', ao3Id: 4242, active: true },
      { name: 'Ola Nordmann', alias: '', active: true },
    ]);

    // Data som ALDRI skal vera med i innstillings-tryggingskopien:
    localStorage.setItem('ao_tokens', JSON.stringify({ loginToken: 'SECRET_TOKEN', authCookie: 'SECRET_COOKIE' }));
    localStorage.setItem('ao_username', 'hemmelignavn');
    localStorage.setItem('ao_password', 'hemmeligpassord');
    localStorage.setItem('ao_private_sites', JSON.stringify([{ name: 'Hemmeleg lokalitet' }]));
    localStorage.setItem('pushEmner_v1', JSON.stringify(['nyheter', 'ao-meldinger']));
    localStorage.setItem('pushBeta_v1', '1');
    localStorage.setItem('fugleobservasjoner_v1', JSON.stringify({ version: 1, observations: [{ id: 'obs-1' }] }));
    localStorage.setItem('kryss_mic_preference_v1', JSON.stringify({ mode: 'device', deviceId: 'hw-mic-123' }));
    localStorage.setItem('network_mode_v1', 'offline');

    const payload = buildSettingsBackupPayload({ nowMs: Date.parse('2026-12-26T12:00:00.000Z') });
    const serialized = JSON.stringify(payload);

    expect(payload.app).toBe('kryss');
    expect(payload.type).toBe(SETTINGS_BACKUP_TYPE);
    expect(payload.schemaVersion).toBe(1);
    expect(payload.exportedAt).toBe('2026-12-26T12:00:00.000Z');

    // Kontroller at ingen ekskluderte/sensitive data lek ut
    expect(serialized).not.toContain('SECRET_TOKEN');
    expect(serialized).not.toContain('SECRET_COOKIE');
    expect(serialized).not.toContain('hemmelignavn');
    expect(serialized).not.toContain('hemmeligpassord');
    expect(serialized).not.toContain('Hemmeleg lokalitet');
    expect(serialized).not.toContain('ao-meldinger');
    expect(serialized).not.toContain('obs-1');
    expect(serialized).not.toContain('hw-mic-123');
    expect(serialized).not.toContain('pushEmner');

    // Kontroller alle 11 inkluderte grupper
    expect(payload.settings.appearance).toMatchObject({
      language: 'nb',
      theme: 'dark',
      textSize: 3,
      hand: 'left',
    });
    expect(payload.settings.appearance.palette.light.accent).toBe('#166534');
    expect(payload.settings.thumbKeyboard).toEqual({
      enabled: false,
      size: { widthPct: 72, heightPx: 240 },
    });
    expect(payload.settings.speciesGroups).toEqual({
      visible: ['8', '11', '1'],
      order: ['11', '8', '1'],
      multiSelect: true,
      checked: ['8', '11'],
    });
    expect(payload.settings.quickPills.shortMaxLen).toBe(4);
    expect(payload.settings.quickPills.activity['8']).toEqual({
      pills: [
        { label: 'Stasjonær', value: '23', short: 'ST' },
        { label: 'Syngende', value: '26', short: 'SYNG' },
      ],
      row1Count: 1,
    });
    expect(payload.settings.quickPills.activity['11']).toEqual({ pills: [], row1Count: 0 });
    expect(payload.settings.quickPills.activity['7'].pills).toHaveLength(1);
    expect(payload.settings.quickPills.stage['1']).toEqual({
      pills: [{ label: 'Blomstring', value: '38', short: 'BL' }],
      row1Count: 1,
    });
    expect(payload.settings.fieldAndMap).toEqual({
      roundTime5: true,
      allowUnknownCount: true,
      bekreftSending: false,
      showPrivateSitesOnMap: true,
      forceOfflineSpecies: true,
      taleKommandoer: false,
      mapBaseLayer: 'Kartverket Topo',
      mapShowLabels: 'uten-linjer',
      aoSearchRadius: 2000,
      locationSortMode: 'standard',
      aoDirectAutoClear: true,
    });
    expect(payload.settings.speechPairs).toHaveLength(1);
    expect(payload.settings.speechPairs[0]).toMatchObject({
      rawNormalized: 'harde ørn',
      speciesName: 'Havørn',
    });
    expect(payload.settings.coObservers).toEqual([
      { name: 'Kari Nordmann', alias: 'karin', ao3Id: 4242 },
      { name: 'Ola Nordmann' },
    ]);
  });

  it('gjenopprettar heile settet av innstillingar på ei tom eining utan å røra observasjonar eller innlogging', () => {
    // Bygg eit rikt oppsett og eksporter
    setLanguage('nn');
    localStorage.setItem('ao_theme', 'dark');
    localStorage.setItem('ao_hand_v1', 'left');
    localStorage.setItem('ao_text_size_v1', '4');
    localStorage.setItem('ao_color_palette_v1', JSON.stringify({
      preset: 'fjord',
      lightPreset: 'fjord',
      darkPreset: 'fjord',
      light: { canvas: '#f1f4f8', accent: '#1d4ed8' },
      dark: { canvas: '#0e1217', accent: '#60a5fa' },
    }));
    localStorage.setItem('ao_thumb_kb_v2', 'off');
    localStorage.setItem('ao_thumb_kb_size_v1', JSON.stringify({ widthPct: 68, heightPx: 196 }));
    localStorage.setItem(VISIBLE_SPECIES_GROUPS_KEY, JSON.stringify(['8', '1']));
    localStorage.setItem(ORDER_SPECIES_GROUPS_KEY, JSON.stringify(['1', '8']));
    localStorage.setItem(MULTI_SELECT_SPECIES_GROUPS_KEY, '1');
    localStorage.setItem(CHECKED_SPECIES_GROUPS_KEY, JSON.stringify(['8', '1']));
    saveShortMaxLen(2);
    saveActivityPills([{ label: 'Overflygende', value: '24', short: 'OF' }], '8');
    saveActivityRow1Count(1, '8');
    saveActivityPills([], '11');
    saveStagePills([{ label: 'I frukt', value: '40', short: 'FR' }], '1');
    saveStageRow1Count(1, '1');
    saveRoundTime5(true);
    saveAllowUnknownCount(true);
    localStorage.setItem('showPrivateSitesOnMap', '1');
    localStorage.setItem('forceOfflineSpecies', '1');
    localStorage.setItem('taleKommandoer_v1', '0');
    localStorage.setItem(MAP_BASELAYER_STORAGE_KEY, 'Kartverket Gråtone');
    localStorage.setItem('mapShowLabels_v1', '0');
    saveAoSearchRadius(1500);
    saveLocationSortMode('standard');
    saveAoDirectAutoClear(true);
    const savedPair2 = recordLearnedSpeciesPair({
      rawText: 'svart and',
      species: { name: 'Svartand', nameNno: 'Svartand', speciesGroupId: '8' },
      taxonGroup: '8',
    });
    expect(savedPair2.saved).toBe(true);
    saveMedobs([{ name: 'Per', alias: 'per1', ao3Id: 99, active: true }]);

    const exportedJson = exportSettingsBackupJson();

    // Nullstill som ei ny eining med eigne observasjonar og innlogging
    localStorage.clear();
    setLanguage('nb');
    localStorage.setItem('fugleobservasjoner_v1', JSON.stringify({ version: 1, observations: [{ id: 'behald-meg' }] }));
    localStorage.setItem('ao_username', 'eksisterande_brukar');
    localStorage.setItem('pushEmner_v1', JSON.stringify(['nyheter']));

    const parsed = parseAndValidateSettingsBackup(exportedJson);
    expect(parsed.ok).toBe(true);
    expect(parsed.summary.speechPairsCount).toBe(1);
    expect(parsed.summary.coObserversCount).toBe(1);

    const applied = applySettingsBackup(parsed.normalized);
    expect(applied.restoredCategories).toContain('appearance');
    expect(applied.coObserversRestored).toBe(1);
    expect(applied.speechPairsImported).toBe(1);

    // Verifiser at alt er gjenoppretta i localStorage og DOM
    expect(getLanguage()).toBe('nn');
    expect(localStorage.getItem('ao_theme')).toBe('dark');
    expect(localStorage.getItem('ao_hand_v1')).toBe('left');
    expect(document.body.dataset.hand).toBe('left');
    expect(localStorage.getItem('ao_text_size_v1')).toBe('4');
    expect(document.documentElement.dataset.textSize).toBe('4');
    expect(JSON.parse(localStorage.getItem('ao_color_palette_v1')).light.accent).toBe('#1d4ed8');
    expect(localStorage.getItem('ao_thumb_kb_v2')).toBe('off');
    expect(JSON.parse(localStorage.getItem('ao_thumb_kb_size_v1'))).toEqual({ widthPct: 68, heightPx: 196 });
    expect(JSON.parse(localStorage.getItem(VISIBLE_SPECIES_GROUPS_KEY))).toEqual(['8', '1']);
    expect(JSON.parse(localStorage.getItem(ORDER_SPECIES_GROUPS_KEY))).toEqual(['1', '8']);
    expect(localStorage.getItem(MULTI_SELECT_SPECIES_GROUPS_KEY)).toBe('1');
    expect(JSON.parse(localStorage.getItem(CHECKED_SPECIES_GROUPS_KEY))).toEqual(['8', '1']);
    expect(loadShortMaxLen()).toBe(2);
    expect(loadActivityPills('8')).toEqual([{ label: 'Overflygende', value: '24', short: 'OF' }]);
    expect(loadActivityRow1Count('8')).toBe(1);
    expect(loadActivityPills('11')).toEqual([]);
    expect(loadStagePills('1')).toEqual([{ label: 'I frukt', value: '40', short: 'FR' }]);
    expect(loadStageRow1Count('1')).toBe(1);
    expect(loadRoundTime5()).toBe(true);
    expect(loadAllowUnknownCount()).toBe(true);
    expect(localStorage.getItem('showPrivateSitesOnMap')).toBe('1');
    expect(localStorage.getItem('forceOfflineSpecies')).toBe('1');
    expect(localStorage.getItem('taleKommandoer_v1')).toBe('0');
    expect(localStorage.getItem(MAP_BASELAYER_STORAGE_KEY)).toBe('Kartverket Gråtone');
    expect(localStorage.getItem('mapShowLabels_v1')).toBe('0');
    expect(loadAoSearchRadius()).toBe(1500);
    expect(loadLocationSortMode()).toBe('standard');
    expect(loadAoDirectAutoClear()).toBe(true);

    const pairs = getLocalLearnedPairs();
    expect(pairs).toHaveLength(1);
    expect(pairs[0].speciesName).toBe('Svartand');

    // Medobservatørar skal alltid ha active: false etter gjenoppretting
    const restoredMedobs = loadMedobs();
    expect(restoredMedobs).toEqual([{ name: 'Per', alias: 'per1', ao3Id: 99, active: false }]);

    // Observasjonar, innlogging og varsel skal vera urørte
    expect(JSON.parse(localStorage.getItem('fugleobservasjoner_v1')).observations[0].id).toBe('behald-meg');
    expect(localStorage.getItem('ao_username')).toBe('eksisterande_brukar');
    expect(JSON.parse(localStorage.getItem('pushEmner_v1'))).toEqual(['nyheter']);
  });

  it('avviser ugyldige filer, observasjonsfiler og for store filer, og klemmar verdiar trygt', () => {
    expect(parseAndValidateSettingsBackup('')).toMatchObject({ ok: false, errorCode: 'empty_file' });
    expect(parseAndValidateSettingsBackup('{ugyldig')).toMatchObject({ ok: false, errorCode: 'invalid_json' });
    expect(parseAndValidateSettingsBackup('x'.repeat(MAX_SETTINGS_BACKUP_BYTES + 10))).toMatchObject({
      ok: false,
      errorCode: 'file_too_large',
    });
    expect(parseAndValidateSettingsBackup(JSON.stringify({
      app: 'kryss',
      type: 'observations-backup',
      data: { version: 1, observations: [] },
    }))).toMatchObject({ ok: false, errorCode: 'observations_backup_file' });
    expect(parseAndValidateSettingsBackup(JSON.stringify({ type: 'other', settings: {} }))).toMatchObject({
      ok: false,
      errorCode: 'invalid_format',
    });

    // Klemming + avvising av farlege nøklar + konsistens mellom visible og checked
    const weird = parseAndValidateSettingsBackup(JSON.stringify({
      app: 'kryss',
      type: SETTINGS_BACKUP_TYPE,
      schemaVersion: 1,
      settings: {
        appearance: {
          language: 'nn',
          textSize: 99,
          palette: { light: { accent: '#abc', canvas: 'javascript:alert(1)' } },
        },
        thumbKeyboard: {
          enabled: true,
          size: { widthPct: 10, heightPx: 999 },
        },
        speciesGroups: {
          visible: ['8', '11'],
          checked: ['99'], // ikkje i visible
        },
        quickPills: {
          shortMaxLen: 99,
          activity: {
            __proto__: { pills: [{ label: 'X', value: '1' }] },
            '8': { pills: [{ label: 'Stasjonær', value: '23', short: 'ALTFORLANG' }], row1Count: 2 },
          },
        },
      },
    }));

    expect(weird.ok).toBe(true);
    expect(weird.normalized.appearance.textSize).toBe(6);
    expect(weird.normalized.appearance.palette.light).toEqual({ accent: '#aabbcc' });
    expect(weird.normalized.thumbKeyboard.size).toEqual({ widthPct: 56, heightPx: 340 });
    expect(weird.normalized.quickPills.shortMaxLen).toBe(5);
    expect(Object.keys(weird.normalized.quickPills.activity)).toEqual(['8']);
    expect(weird.normalized.quickPills.activity['8'].pills[0].short).toBe('ALTFO');

    applySettingsBackup(weird.normalized);
    expect(JSON.parse(localStorage.getItem(CHECKED_SPECIES_GROUPS_KEY))).toEqual(['8']);
    expect(localStorage.getItem(SPEECH_LEARNING_PAIRS_KEY)).toBeNull();
  });

  it('plasserer tryggingskopi av appinnstillingar i seksjonen Offline-data og sikkerheitskopi i settings.html', () => {
    const html = fs.readFileSync(path.resolve(__dirname, '../../public/settings.html'), 'utf-8');
    const secDataStart = html.indexOf('id="sec-data"');
    const secOtherStart = html.indexOf('id="sec-other"');
    expect(secDataStart).toBeGreaterThan(-1);
    expect(secOtherStart).toBeGreaterThan(secDataStart);

    const secDataHtml = html.slice(secDataStart, secOtherStart);
    expect(secDataHtml).toContain('id="storage-management-section"');
    expect(secDataHtml).toContain('id="backup-download"');
    expect(secDataHtml).toContain('id="settings-backup-section"');
    expect(secDataHtml).toContain('id="settings-backup-download"');
    expect(secDataHtml).toContain('id="settings-backup-restore"');
    expect(secDataHtml).toContain('id="settings-backup-confirm"');
  });
});
