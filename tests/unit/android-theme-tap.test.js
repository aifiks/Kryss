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
});
