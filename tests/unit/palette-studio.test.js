import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { initPaletteStudio, buildPaletteSummaryText } from '../../public/js/palette-studio.js';

const ROOT = path.resolve(__dirname, '../..');
const themeScript = fs.readFileSync(path.join(ROOT, 'public/js/theme.js'), 'utf-8');

function mountStudioDom() {
  document.body.innerHTML = `
    <section id="palette-studio">
      <span id="palette-active-badge"></span>
      <div id="palette-mode-seg">
        <button type="button" data-palette-mode="light" aria-checked="false">Lyst</button>
        <button type="button" data-palette-mode="dark" aria-checked="false">Mørkt</button>
      </div>
      <div id="palette-presets-grid"></div>
      <div id="palette-fields-wrap"></div>
      <div id="palette-summary-list"></div>
      <button type="button" id="palette-copy-btn">Kopier</button>
      <button type="button" id="palette-reset-btn">Nullstill</button>
      <p id="palette-status" hidden></p>
    </section>
  `;
}

describe('Temaveljar og fargepalett i innstillingane', () => {
  beforeEach(() => {
    localStorage.clear();
    document.head.innerHTML = '<meta name="theme-color" content="#ffffff" />';
    document.body.className = '';
    document.body.removeAttribute('style');
    document.documentElement.style.backgroundColor = '';
    document.documentElement.style.colorScheme = '';
    delete window.__kryssPalette;
    mountStudioDom();
  });

  it('brukar den valde lyse standardpaletten og varm oransje i mørkt tema, og rører ikkje toppknappane', () => {
    localStorage.setItem('ao_theme', 'light');
    eval(themeScript);
    initPaletteStudio();

    const defaultCfg = window.__kryssPalette.loadConfig();
    expect(defaultCfg.lightPreset).toBe('kryss-default');
    expect(defaultCfg.darkPreset).toBe('kryss-default');
    expect(defaultCfg.light.canvas).toBe('#feffff');
    expect(defaultCfg.light.accent).toBe('#161614');
    expect(defaultCfg.light.actionBg).toBe('#161614');
    expect(defaultCfg.light.positive).toBe('#000000');
    expect(defaultCfg.dark.accent).toBe('#f97316');

    const forestBtn = document.querySelector('[data-palette-preset="forest"]');
    expect(forestBtn).not.toBeNull();
    forestBtn.click();

    expect(document.body.style.getPropertyValue('--felt-warm')).toBe('#166534');
    expect(document.body.style.getPropertyValue('--felt-action-bg')).toBe('#166534');
    expect(document.body.style.getPropertyValue('--felt-seg-active-ink')).toBe('#166534');
    expect(document.body.style.getPropertyValue('--felt-header-warm')).toBe('');

    const darkBtn = document.querySelector('[data-palette-mode="dark"]');
    darkBtn.click();

    expect(document.body.classList.contains('theme-light')).toBe(false);
    expect(document.body.style.getPropertyValue('--felt-warm')).toBe('#f97316');
    expect(document.body.style.getPropertyValue('--felt-seg-active-border')).toBe('#f97316');
    expect(document.body.style.getPropertyValue('--felt-header-warm')).toBe('');

    const stored = JSON.parse(localStorage.getItem('ao_color_palette_v1'));
    expect(stored.lightPreset).toBe('forest');
    expect(stored.darkPreset).toBe('kryss-default');
  });

  it('let brukaren justera valboksar, handlingsknappar og sjå kontrast og fargeoversikt', () => {
    localStorage.setItem('ao_theme', 'light');
    eval(themeScript);
    initPaletteStudio();

    const segBgRow = document.querySelector('[data-palette-field="segActiveBg"]');
    const segBgInput = segBgRow.querySelector('.palette-hex-input');
    segBgInput.value = '#14532d';
    segBgInput.dispatchEvent(new Event('input', { bubbles: true }));

    const segInkRow = document.querySelector('[data-palette-field="segActiveInk"]');
    const segInkInput = segInkRow.querySelector('.palette-hex-input');
    segInkInput.value = '#ffffff';
    segInkInput.dispatchEvent(new Event('input', { bubbles: true }));

    const actionRow = document.querySelector('[data-palette-field="actionBg"]');
    const actionInput = actionRow.querySelector('.palette-hex-input');
    actionInput.value = '#15803d';
    actionInput.dispatchEvent(new Event('input', { bubbles: true }));

    expect(document.body.style.getPropertyValue('--felt-seg-active-bg')).toBe('#14532d');
    expect(document.body.style.getPropertyValue('--felt-seg-active-ink')).toBe('#ffffff');
    expect(document.body.style.getPropertyValue('--felt-action-bg')).toBe('#15803d');

    const choicesContrast = document.querySelector('[data-contrast-badge="choices"]');
    expect(choicesContrast.textContent).toContain('AAA');
    expect(choicesContrast.classList.contains('is-low')).toBe(false);

    const stored = JSON.parse(localStorage.getItem('ao_color_palette_v1'));
    expect(stored.lightPreset).toBe('custom');
    expect(stored.darkPreset).toBe('kryss-default');
    expect(stored.light.segActiveBg).toBe('#14532d');
    expect(stored.light.actionBg).toBe('#15803d');

    const summaryText = buildPaletteSummaryText(stored, window.__kryssPalette.FIELDS);
    expect(summaryText).toContain('#14532D');
    expect(summaryText).toContain('--felt-seg-active-bg');
    expect(summaryText).toContain('--felt-action-bg');
    expect(document.getElementById('palette-summary-list').textContent).toContain('#15803D');

    document.getElementById('palette-reset-btn').click();
    expect(localStorage.getItem('ao_color_palette_v1')).toBeNull();
    expect(document.body.style.getPropertyValue('--felt-seg-active-bg')).toBe('');
  });

  it('ligg på eiga side (/temaveljar.html) med knapp frå innstillingane og offline-cache', () => {
    const settingsHtml = fs.readFileSync(path.join(ROOT, 'public/settings.html'), 'utf-8');
    const palettePageHtml = fs.readFileSync(path.join(ROOT, 'public/temaveljar.html'), 'utf-8');
    const swJs = fs.readFileSync(path.join(ROOT, 'public/sw.js'), 'utf-8');

    expect(settingsHtml).toContain('href="/temaveljar.html"');
    expect(settingsHtml).not.toContain('id="palette-studio"');
    expect(settingsHtml).not.toContain('settings.profile_link');

    expect(palettePageHtml).toContain('id="palette-studio"');
    expect(palettePageHtml).toContain('initPaletteStudio');
    expect(palettePageHtml).toContain('href="/settings.html"');

    expect(swJs).toContain("'/temaveljar.html'");
  });

  it('gjenkjenner standardoppsettet sjølv om lagra preset er custom, og når fargar vert stilte tilbake', () => {
    localStorage.setItem('ao_theme', 'light');
    eval(themeScript);
    const defaultsLight = window.__kryssPalette.getDefaults('light');
    const defaultsDark = window.__kryssPalette.getDefaults('dark');

    // Simuler gammal lagra konfigurasjon merkt "custom" med nøyaktig standardfargane
    localStorage.setItem('ao_color_palette_v1', JSON.stringify({
      preset: 'custom',
      lightPreset: 'custom',
      darkPreset: 'custom',
      light: defaultsLight,
      dark: defaultsDark,
    }));

    const loaded = window.__kryssPalette.loadConfig();
    expect(loaded.lightPreset).toBe('kryss-default');
    expect(loaded.darkPreset).toBe('kryss-default');

    initPaletteStudio();
    const defaultCard = document.querySelector('[data-palette-preset="kryss-default"]');
    expect(defaultCard.getAttribute('aria-pressed')).toBe('true');

    // Endre éin farge → blir custom; endre tilbake til standard → gjenkjenner kryss-default
    const hexInput = document.querySelector('[data-palette-field="accent"] .palette-hex-input');
    hexInput.value = '#123456';
    hexInput.dispatchEvent(new Event('input'));
    expect(window.__kryssPalette.loadConfig().lightPreset).toBe('custom');
    expect(defaultCard.getAttribute('aria-pressed')).toBe('false');

    hexInput.value = defaultsLight.accent;
    hexInput.dispatchEvent(new Event('input'));
    expect(window.__kryssPalette.loadConfig().lightPreset).toBe('kryss-default');
    expect(defaultCard.getAttribute('aria-pressed')).toBe('true');
  });

  it('brukar norsk namn for Djup blågrøn / Dyp blågrønn i i18n-filene', () => {
    const nn = fs.readFileSync(path.join(ROOT, 'public/js/i18n/nn.js'), 'utf-8');
    const nb = fs.readFileSync(path.join(ROOT, 'public/js/i18n/nb.js'), 'utf-8');
    expect(nn).toContain("'settings.palette.preset.deep_teal': 'Djup blågrøn'");
    expect(nb).toContain("'settings.palette.preset.deep_teal': 'Dyp blågrønn'");
  });
});
