import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '../..');

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf-8');
}

describe('Android temafarge, knapperad og trykkmarkering', () => {
  beforeEach(() => {
    document.head.innerHTML = '<meta name="theme-color" content="#ffffff" />';
    document.documentElement.style.backgroundColor = '';
    document.documentElement.style.colorScheme = '';
    document.body.className = 'page-report';
    localStorage.clear();
  });

  it('manifest.json og HTML-sider brukar ikkje generisk blå theme-color og støttar edge-to-edge', () => {
    const manifest = JSON.parse(read('public/manifest.json'));
    const pkg = JSON.parse(read('package.json'));
    expect(manifest.background_color).toBe('#1a1a18');
    expect(manifest.theme_color).toBe('#1a1a18');

    for (const htmlFile of ['public/index.html', 'public/arter.html']) {
      const html = read(htmlFile);
      expect(html).toContain('<meta name="theme-color" content="#ffffff" />');
      expect(html).toContain('viewport-fit=cover');
      expect(html).toContain(`/js/theme.js?v=${pkg.version}`);
    }

    expect(read('public/index.html')).toContain(`/js/main.js?v=${pkg.version}`);
    expect(read('public/arter.html')).toContain(`/js/arter.js?v=${pkg.version}`);
    expect(read('public/feedback.html')).toContain('<meta name="theme-color" content="#ffffff" />');
  });

  it('theme.js synkroniserer theme-color, colorScheme og html-bakgrunn dynamisk mellom lyst og mørkt tema', () => {
    const themeScript = read('public/js/theme.js');

    localStorage.setItem('ao_theme', 'dark');
    eval(themeScript);
    expect(document.querySelector('meta[name="theme-color"]').getAttribute('content')).toBe('#1a1a18');
    expect(document.documentElement.style.colorScheme).toBe('dark');
    expect(document.documentElement.style.backgroundColor).toBe('rgb(26, 26, 24)');

    document.body.classList.add('theme-light');
    window.__syncThemeColor();
    expect(document.querySelector('meta[name="theme-color"]').getAttribute('content')).toBe('#ffffff');
    expect(document.documentElement.style.colorScheme).toBe('light');
    expect(document.documentElement.style.backgroundColor).toBe('rgb(255, 255, 255)');
  });

  it('8-felt-layout.css og 9-felt-sider.css set rotfarge på html og fjernar blå trykkmarkering/fokusstriper', () => {
    const feltCss = read('public/css/8-felt-layout.css');
    expect(feltCss).toContain('background-color: #1a1a18;');
    expect(feltCss).toContain('background-color: #ffffff;');
    expect(feltCss).toContain('color-scheme: light;');
    expect(feltCss).toContain('-webkit-tap-highlight-color: transparent;');
    expect(feltCss).toContain('accent-color: var(--felt-warm);');
    expect(feltCss).toContain('.felt-nav-tab:focus:not(:focus-visible)');

    const siderCss = read('public/css/9-felt-sider.css');
    expect(siderCss).toContain('html:has(body.felt-side)');
    expect(siderCss).toContain('-webkit-tap-highlight-color: transparent;');
    expect(siderCss).toContain('accent-color: var(--felt-warm);');
    expect(siderCss).toContain('body.felt-side .felt-side-back:focus:not(:focus-visible)');
  });

  it('vernar både minikart og storekart mot mørk modus i Samsung Browser', () => {
    const feltCss = read('public/css/8-felt-layout.css');
    const mapHtml = read('public/map.html');
    const feltJs = read('public/js/felt-layout.js');
    const mapJs = read('public/js/map.js');

    expect(feltCss).toContain('.felt-mini-map-canvas.leaflet-container');
    expect(feltCss).toContain('html.samsung-browser body.layout-tommel.page-report .felt-mini-map-canvas');
    expect(feltCss).toContain('html:not(.samsung-browser) body.layout-tommel.page-report:not(.theme-light) .felt-mini-map-canvas .leaflet-tile-pane');
    expect(mapHtml).toContain('html.samsung-browser #map');
    expect(mapHtml).toContain('SamsungBrowser');
    expect(mapHtml).toContain('<meta name="darkreader-lock" />');
    expect(read('public/index.html')).toContain('<meta name="darkreader-lock" />');
    expect(read('public/arter.html')).toContain('<meta name="color-scheme" content="light dark" />');
    expect(read('public/arter.html')).toContain('<meta name="darkreader-lock" />');
    expect(feltJs).toContain('preferCanvas: isSamsungBrowser()');
    expect(mapJs).toContain('preferCanvas: isSamsungBrowser()');

    const origUA = navigator.userAgent;
    Object.defineProperty(navigator, 'userAgent', {
      value: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36',
      configurable: true,
    });
    document.documentElement.classList.remove('samsung-browser');
    try {
      eval(read('public/js/theme.js'));
      expect(document.documentElement.classList.contains('samsung-browser')).toBe(true);
    } finally {
      Object.defineProperty(navigator, 'userAgent', { value: origUA, configurable: true });
      document.documentElement.classList.remove('samsung-browser');
    }
  });
});
