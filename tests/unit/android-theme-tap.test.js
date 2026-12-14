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
    document.body.className = 'page-report';
    localStorage.clear();
  });

  it('manifest.json og HTML-sider brukar ikkje generisk blå theme-color', () => {
    const manifest = JSON.parse(read('public/manifest.json'));
    expect(manifest.theme_color).toBe('#ffffff');

    for (const htmlFile of ['public/index.html', 'public/arter.html', 'public/feedback.html']) {
      const html = read(htmlFile);
      expect(html).toContain('<meta name="theme-color" content="#ffffff" />');
    }
  });

  it('theme.js synkroniserer meta[name="theme-color"] dynamisk mellom lyst og mørkt tema', () => {
    const themeScript = read('public/js/theme.js');

    localStorage.setItem('ao_theme', 'dark');
    eval(themeScript);
    expect(document.querySelector('meta[name="theme-color"]').getAttribute('content')).toBe('#1a1a18');

    document.body.classList.add('theme-light');
    window.__syncThemeColor();
    expect(document.querySelector('meta[name="theme-color"]').getAttribute('content')).toBe('#ffffff');
  });

  it('8-felt-layout.css og 9-felt-sider.css fjernar blå trykkmarkering og uønskte fokusstriper', () => {
    const feltCss = read('public/css/8-felt-layout.css');
    expect(feltCss).toContain('-webkit-tap-highlight-color: transparent;');
    expect(feltCss).toContain('accent-color: var(--felt-warm);');
    expect(feltCss).toContain('.felt-nav-tab:focus:not(:focus-visible)');

    const siderCss = read('public/css/9-felt-sider.css');
    expect(siderCss).toContain('-webkit-tap-highlight-color: transparent;');
    expect(siderCss).toContain('accent-color: var(--felt-warm);');
    expect(siderCss).toContain('body.felt-side .felt-side-back:focus:not(:focus-visible)');
  });
});
