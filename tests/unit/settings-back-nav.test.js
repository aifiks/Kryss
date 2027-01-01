// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import vm from 'vm';

const ROOT = path.resolve(__dirname, '../..');
const themeJs = fs.readFileSync(path.join(ROOT, 'public/js/theme.js'), 'utf-8');
const settingsHtml = fs.readFileSync(path.join(ROOT, 'public/settings.html'), 'utf-8');

function runThemeJs() {
  vm.runInThisContext(themeJs, { filename: 'public/js/theme.js' });
}

describe('Attende-knapp på eitt trykk i innstillingane', () => {
  let origReferrerDesc;

  beforeEach(() => {
    origReferrerDesc = Object.getOwnPropertyDescriptor(document, 'referrer');
    document.body.className = '';
    document.body.removeAttribute('data-back-to-report');
    document.body.removeAttribute('data-no-side-nav');
    document.body.innerHTML = '';
    localStorage.clear();
    sessionStorage.clear();
    window.history.replaceState(null, '', '/settings.html');
  });

  afterEach(() => {
    if (origReferrerDesc) {
      Object.defineProperty(document, 'referrer', origReferrerDesc);
    } else {
      Object.defineProperty(document, 'referrer', {
        configurable: true,
        get: () => '',
      });
    }
    vi.restoreAllMocks();
  });

  function setReferrer(url) {
    Object.defineProperty(document, 'referrer', {
      configurable: true,
      get: () => url,
    });
  }

  it('peikar direkte attende til registreringsbiletet utan history.back() i settings.html', () => {
    expect(settingsHtml).toContain('<body data-back-to-report="true"');

    setReferrer(`${window.location.origin}/`);
    document.body.setAttribute('data-back-to-report', 'true');
    document.body.innerHTML = `
      <div class="settings-card">
        <a href="/" class="settings-back-top" data-i18n="settings.back_link">← Attende</a>
        <div class="settings-footer-back">
          <a href="/" data-i18n="settings.back_link">← Attende</a>
        </div>
      </div>
    `;

    const backSpy = vi.spyOn(window.history, 'back').mockImplementation(() => {});
    runThemeJs();

    const floatingBack = document.querySelector('.felt-side-back');
    expect(floatingBack).toBeTruthy();
    expect(floatingBack.getAttribute('href')).toBe('/');

    const clickEv = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    floatingBack.dispatchEvent(clickEv);

    expect(clickEv.defaultPrevented).toBe(false);
    expect(backSpy).not.toHaveBeenCalled();
  });

  it('hugsast siste rapporteringsside (t.d. /arter.html?gruppe=11) sjølv etter tur innom temaveljar eller anna underside', () => {
    // 1. Brukaren startar på ei anna artsgruppe enn fuglar
    window.history.replaceState(null, '', '/arter.html?gruppe=11&open=list&_fresh=1');
    document.body.className = 'page-report';
    runThemeJs();

    expect(sessionStorage.getItem('kryss_last_report_url_v1')).toBe('/arter.html?gruppe=11');

    // 2. Brukaren kjem attende til settings.html frå ei underside (t.d. temaveljar.html)
    document.body.className = '';
    document.body.setAttribute('data-back-to-report', 'true');
    document.body.innerHTML = `
      <div class="settings-card">
        <a href="/" class="settings-back-top" data-i18n="settings.back_link">← Attende</a>
        <div class="settings-footer-back">
          <a href="/" data-i18n="settings.back_link">← Attende</a>
        </div>
      </div>
    `;
    window.history.replaceState(null, '', '/settings.html');
    setReferrer(`${window.location.origin}/temaveljar.html`);

    const backSpy = vi.spyOn(window.history, 'back').mockImplementation(() => {});
    runThemeJs();

    const floatingBack = document.querySelector('.felt-side-back');
    const topBack = document.querySelector('.settings-back-top');
    const footerBack = document.querySelector('.settings-footer-back a');

    expect(floatingBack.getAttribute('href')).toBe('/arter.html?gruppe=11');
    expect(topBack.getAttribute('href')).toBe('/arter.html?gruppe=11');
    expect(footerBack.getAttribute('href')).toBe('/arter.html?gruppe=11');

    const ev = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    floatingBack.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
    expect(backSpy).not.toHaveBeenCalled();
  });

  it('brukar replaceState i staden for historikksteg ved klikk på seksjonssnarvegar i settings.html', () => {
    expect(settingsHtml).toContain("ev.target.closest('a[href^=\"#\"]')");
    expect(settingsHtml).toContain('window.history.replaceState(window.history.state, \'\', `#${rawId}`)');
    expect(settingsHtml).toContain('openDisclosureForId(id)');
  });
});
