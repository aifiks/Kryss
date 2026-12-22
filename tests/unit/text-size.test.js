import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import nn from '../../public/js/i18n/nn.js';
import nb from '../../public/js/i18n/nb.js';

const ROOT = path.resolve(__dirname, '../..');
const read = (relPath) => fs.readFileSync(path.join(ROOT, relPath), 'utf-8');

function runThemeScript(initialStorage = {}) {
  localStorage.clear();
  for (const [k, v] of Object.entries(initialStorage)) {
    localStorage.setItem(k, v);
  }
  document.body.className = '';
  document.documentElement.style.removeProperty('--text-size-offset');
  delete document.documentElement.dataset.textSize;
  delete document.body.dataset.textSize;

  const src = read('public/js/theme.js');
  vm.runInThisContext(src, { filename: 'public/js/theme.js' });
}

describe('Tekststorleik-innstilling', () => {
  beforeEach(() => {
    localStorage.clear();
    document.body.className = '';
  });

  it('set standard 0px og avgrensar ugyldige verdiar til [-2, 6] i theme.js', () => {
    runThemeScript();
    expect(document.documentElement.style.getPropertyValue('--text-size-offset')).toBe('0px');
    expect(document.documentElement.dataset.textSize).toBe('0');

    runThemeScript({ ao_text_size_v1: '4' });
    expect(document.documentElement.style.getPropertyValue('--text-size-offset')).toBe('4px');
    expect(document.body.dataset.textSize).toBe('4');

    runThemeScript({ ao_text_size_v1: '99' });
    expect(document.documentElement.style.getPropertyValue('--text-size-offset')).toBe('6px');

    runThemeScript({ ao_text_size_v1: '-10' });
    expect(document.documentElement.style.getPropertyValue('--text-size-offset')).toBe('-2px');

    runThemeScript({ ao_text_size_v1: 'ugyldig' });
    expect(document.documentElement.style.getPropertyValue('--text-size-offset')).toBe('0px');

    expect(window.__applyTextSize(3)).toBe(3);
    expect(document.documentElement.style.getPropertyValue('--text-size-offset')).toBe('3px');
  });

  it('skalerer undersider via rot-fontstorleik og hindrar iOS-autozoom i 9-felt-sider.css', () => {
    const css = read('public/css/9-felt-sider.css');
    expect(css).toMatch(/html:has\(body\.felt-side\)\s*\{[\s\S]*?font-size:\s*calc\(16px \+ var\(--text-size-offset,\s*0px\)\);/);
    expect(css).toContain('font-size: max(16px, 1rem) !important;');
  });

  it('skalerer målestokk, lokalitetsvisar, søkefelt og Liste/Send i 8-felt-layout.css', () => {
    const css = read('public/css/8-felt-layout.css');
    expect(css).toMatch(/#loc-pinned \.loc-pinned-name\s*\{[\s\S]*?calc\(13\.5px \+ var\(--text-size-offset,\s*0px\)\)/);
    expect(css).toMatch(/#loc-pinned \.loc-pinned-visit\s*\{[\s\S]*?calc\(11\.5px \+ var\(--text-size-offset,\s*0px\)\)/);
    expect(css).toMatch(/\.felt-mini-map-scale \.leaflet-control-scale-line\s*\{[\s\S]*?calc\(10\.5px \+ var\(--text-size-offset,\s*0px\)\)/);
    expect(css).toMatch(/body\.layout-tommel\.page-report #search\s*\{[\s\S]*?calc\(16px \+ var\(--text-size-offset,\s*0px\)\)/);
    expect(css).toMatch(/\.felt-search-mirror\s*\{[\s\S]*?calc\(16px \+ var\(--text-size-offset,\s*0px\)\)/);
    expect(css).toMatch(/body\.layout-tommel\.page-report \.felt-sheet\.is-list\s*\{[\s\S]*?calc\(16px \+ var\(--text-size-offset,\s*0px\)\)/);
    expect(css).toMatch(/\.felt-sheet\.is-list \.obs-species\s*\{[\s\S]*?calc\(0\.92rem \+ var\(--text-size-offset,\s*0px\)\)/);
  });

  it('har +- stepper (−2 til +6) på settings.html og nøklar på både nn og nb', () => {
    const settingsHtml = read('public/settings.html');
    expect(settingsHtml).toContain('id="text-size-dec"');
    expect(settingsHtml).toContain('id="text-size-value"');
    expect(settingsHtml).toContain('id="text-size-inc"');
    expect(settingsHtml).toContain("TEXT_SIZE_KEY = 'ao_text_size_v1'");
    expect(settingsHtml).toContain('TEXT_SIZE_MIN = -2');
    expect(settingsHtml).toContain('TEXT_SIZE_MAX = 6');

    for (const key of [
      'settings.text_size.label',
      'settings.text_size.desc',
      'settings.text_size.decrease',
      'settings.text_size.increase',
    ]) {
      expect(nn[key]).toBeTruthy();
      expect(nb[key]).toBeTruthy();
    }
    expect(nn['settings.text_size.label']).toBe('Tekststorleik');
  });

  it('koplar varsler.html til i18n og bruker «Varsel» på nynorsk', () => {
    const varslerHtml = read('public/varsler.html');
    expect(varslerHtml).toContain("import { t, applyTranslations, getLanguage } from './js/i18n.js';");
    expect(varslerHtml).toContain('data-i18n="varsler.heading"');
    expect(varslerHtml).toContain('data-i18n="varsler.ingress"');
    expect(varslerHtml).toContain('data-i18n="settings.back_link"');
    expect(varslerHtml).toContain("t('varsler.title')");
    expect(varslerHtml).toContain("t('varsler.saved')");
    expect(varslerHtml).toContain("t('varsler.disabled')");

    expect(nn['varsler.title']).toBe('Varsel');
    expect(nn['varsler.heading']).toBe('🔔 Varsel');
    expect(nn['index.varsler_link']).toBe('Varsel');
    expect(nn['settings.notifications_link']).toContain('Varsel');
    expect(nn['varsler.disabled']).not.toMatch(/varsler/i);
  });
});
