import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

describe('Offline mode protection for force-update-btn in footer', () => {
  const indexHtml = fs.readFileSync(path.resolve(__dirname, '../../public/index.html'), 'utf-8');
  const arterHtml = fs.readFileSync(path.resolve(__dirname, '../../public/arter.html'), 'utf-8');
  const settingsHtml = fs.readFileSync(path.resolve(__dirname, '../../public/settings.html'), 'utf-8');
  const forceUpdateJs = fs.readFileSync(path.resolve(__dirname, '../../public/js/force-update.js'), 'utf-8');

  it('har force-update-btn i footer på rapporteringssidene og ikke i settings.html', () => {
    expect(indexHtml).toContain('id="force-update-btn"');
    expect(arterHtml).toContain('id="force-update-btn"');
    expect(settingsHtml).not.toContain('id="force-update-btn"');
  });

  it('har modal-elementet #offline-update-modal med riktig tekst og knapper', () => {
    expect(forceUpdateJs).toContain("modal.id = 'offline-update-modal'");
    expect(forceUpdateJs).toContain("t('settings.update.offline_body')");
    expect(forceUpdateJs).toContain("closeBtn.id = 'offline-update-close-btn'");
  });

  it('deaktiverer Hent nyeste versjon i offline-modus', () => {
    expect(forceUpdateJs).toContain('function isAppOffline()');
    expect(forceUpdateJs).toContain('function updateForceUpdateBtnState()');
    expect(forceUpdateJs).toContain("forceUpdateBtn.setAttribute('aria-disabled', 'true');");
    expect(forceUpdateJs).toContain("cursor = 'not-allowed'");
  });

  it('viser modalen når knappen klikkes i offline-modus og stopper oppdatering', () => {
    expect(forceUpdateJs).toContain('if (isAppOffline())');
    expect(forceUpdateJs).toContain('openOfflineUpdateModal()');
  });

  it('har tidsavbrudd rundt SW-avregistrering og cache-rydding så oppdatering ikke henger', () => {
    expect(forceUpdateJs).toContain('RYDDING_MAKS_MS');
    expect(forceUpdateJs).toContain('Promise.race');
  });

  it('viser Venstre hånd til venstre og Høyre hånd til høyre i tommelgrep-valget', () => {
    const leftIdx = settingsHtml.indexOf('data-hand-value="left"');
    const rightIdx = settingsHtml.indexOf('data-hand-value="right"');
    expect(leftIdx).toBeGreaterThan(-1);
    expect(rightIdx).toBeGreaterThan(leftIdx);
  });

  it('varsler SW med FORCE_CLEAR_CACHES og tvinger revalidering med cache: reload', () => {
    expect(forceUpdateJs).toContain('FORCE_CLEAR_CACHES');
    expect(forceUpdateJs).toContain("cache: 'reload'");
    expect(forceUpdateJs).toContain('reloadTargets');
  });

  it('har fjernet Tema-velgeren og lagt til Tommeltastatur-bryter i Innstillinger', () => {
    expect(settingsHtml).not.toContain('id="theme-seg"');
    expect(settingsHtml).not.toContain('data-theme-value=');
    expect(settingsHtml).toContain('id="thumb-kb-toggle"');
    expect(settingsHtml).toContain('ao_thumb_kb_v2');
    expect(settingsHtml).toContain('settings.thumb_kb.label');
  });
});
