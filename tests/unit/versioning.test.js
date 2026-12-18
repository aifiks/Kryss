import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { VERSION, APP_VERSION } from '../../public/js/version.js';

const ROOT = path.resolve(__dirname, '../..');

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf-8');
}

describe('Versjonering og endringslogg (Kryss)', () => {
  it('held Semantic Versioning synkronisert mellom package.json, kode og HTML', () => {
    const pkg = JSON.parse(read('package.json'));
    expect(pkg.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(VERSION).toBe(pkg.version);
    expect(APP_VERSION).toBe(pkg.version);

    expect(read('public/js/offline-db.js')).toContain(`/sw.js?v=${pkg.version}`);
    expect(read('public/js/i18n.js')).toContain(`./i18n/nb.js?v=${pkg.version}`);
    expect(read('public/js/i18n.js')).toContain(`./i18n/nn.js?v=${pkg.version}`);
    expect(read('public/style.css')).toContain(`8-felt-layout.css?v=${pkg.version}`);
    expect(read('public/index.html')).toContain(`const VERSION = '${pkg.version}';`);
    expect(read('public/arter.html')).toContain(`<span id="version">${pkg.version}</span>`);
    expect(read('public/map.html')).toContain(`/js/map.js?v=${pkg.version}`);
  });

  it('har gjeldande versjon på nynorsk øvst i CHANGELOG.md og public/changelog.html', () => {
    const pkg = JSON.parse(read('package.json'));
    const changelogMd = read('CHANGELOG.md');
    expect(changelogMd).toContain(`## [${pkg.version}] - `);
    expect(changelogMd).toMatch(new RegExp(`## \\[${pkg.version.replace(/\./g, '\\.')}\\] - \\d{4}-\\d{2}-\\d{2}`));
    expect(changelogMd).toContain('### Lagt til');
    expect(changelogMd).not.toContain('1.15.0');
    expect(changelogMd).not.toContain('v1.75');

    const changelogHtml = read('public/changelog.html');
    expect(changelogHtml).toContain(`<span class="version-number">${pkg.version}</span>`);
    expect(changelogHtml).toMatch(/<span class="version-date">\d{4}-\d{2}-\d{2}<\/span>/);
    expect(changelogHtml).not.toContain('v1.75');
    expect(changelogHtml).not.toContain('v1.0');
  });

  it('importerer getLanguage i modulblokka i public/aktivitetsknappar.html der updatePillsGroupLabels brukar han', () => {
    const pillsHtml = read('public/aktivitetsknappar.html');
    expect(pillsHtml).toMatch(/import\s*\{[^}]*\bgetLanguage\b[^}]*\}\s*from\s*['"]\.\/js\/i18n\.js[^'"]*['"]/);
    expect(pillsHtml).toContain('updatePillsGroupLabels();');
  });

  it('sikrer at både AI Studio og Antigravity har reglar og skill for versjonering og endringslogg', () => {
    const geminiMd = read('GEMINI.md');
    const agentsMd = read('AGENTS.md');
    const antigravityRule = read('.agent/rules/versjonering-og-endringslogg.md');
    const antigravitySkill = read('.agent/skills/versjonering-og-endringslogg/SKILL.md');
    const agentsSkill = read('.agents/skills/versjonering-og-endringslogg/SKILL.md');

    for (const doc of [geminiMd, antigravityRule, antigravitySkill, agentsSkill]) {
      expect(doc).toContain('Semantic Versioning');
      expect(doc).toContain('0.1.0');
      expect(doc).toContain('CHANGELOG.md');
      expect(doc).toContain('nynorsk');
      expect(doc).toContain('a-infinitiv');
    }

    expect(antigravityRule).toContain('trigger: always_on');
    expect(agentsMd).toContain('Semantic Versioning');
    expect(agentsMd).not.toContain('Ikke bump versjonsnummer i en PR');
  });
});
