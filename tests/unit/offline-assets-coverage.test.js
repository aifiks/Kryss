import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const PUBLIC_DIR = path.resolve(__dirname, '../../public');
const SW_PATH = path.join(PUBLIC_DIR, 'sw.js');

function readListFromSw(swSource, constName) {
  const re = new RegExp(`const\\s+${constName}\\s*=\\s*\\[([\\s\\S]*?)\\];`);
  const match = swSource.match(re);
  if (!match) return [];
  return [...match[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
}

function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(?<!:)\/\/.*$/gm, '');
}

function resolveModulePath(fromWebPath, specifier) {
  const clean = specifier.split(/[?#]/, 1)[0];
  if (!clean.endsWith('.js')) return null;
  if (clean.startsWith('/')) return clean;
  if (clean.startsWith('.')) {
    return path.posix.normalize(path.posix.join(path.posix.dirname(fromWebPath), clean));
  }
  return null;
}

describe('Offline-cache dekning i public/sw.js', () => {
  const swSource = fs.readFileSync(SW_PATH, 'utf8');
  const staticAssets = new Set(readListFromSw(swSource, 'STATIC_ASSETS').filter((a) => a.startsWith('/')));
  const optionalAssets = new Set(
    readListFromSw(swSource, 'OPTIONAL_OFFLINE_SPECIES_ASSETS').filter((a) => a.startsWith('/')),
  );
  const htmlPages = fs
    .readdirSync(PUBLIC_DIR)
    .filter((name) => name.endsWith('.html'))
    .sort()
    .map((name) => `/${name}`);

  it('inneheld alle lokale .html-sider i STATIC_ASSETS', () => {
    const missing = htmlPages.filter((page) => !staticAssets.has(page));
    expect(missing, `HTML-sider manglar i STATIC_ASSETS: ${missing.join(', ')}`).toEqual([]);
  });

  it('inneheld alle lokale stilark (inkl. @import i style.css) i STATIC_ASSETS', () => {
    const missing = new Set();

    for (const page of htmlPages) {
      const html = stripComments(fs.readFileSync(path.join(PUBLIC_DIR, page.slice(1)), 'utf8'));
      for (const m of html.matchAll(/<link[^>]+href=["'](\/(?:style\.css|css\/[^"'?#]+))/g)) {
        if (!staticAssets.has(m[1])) missing.add(`${page} -> ${m[1]}`);
      }
    }

    const styleCssPath = path.join(PUBLIC_DIR, 'style.css');
    const styleCss = stripComments(fs.readFileSync(styleCssPath, 'utf8'));
    for (const m of styleCss.matchAll(/@import\s+(?:url\()?["']([^"'?#]+\.css)/g)) {
      const resolved = m[1].startsWith('/') ? m[1] : `/${m[1].replace(/^\.\//, '')}`;
      if (!staticAssets.has(resolved)) missing.add(`/style.css -> ${resolved}`);
    }

    expect([...missing].sort(), `CSS-filer manglar i STATIC_ASSETS: ${[...missing].join(', ')}`).toEqual([]);
  });

  it('inneheld heile den rekursive ES-modul-importgrafen frå alle HTML-sider i STATIC_ASSETS', () => {
    const queue = [];
    for (const page of htmlPages) {
      const html = stripComments(fs.readFileSync(path.join(PUBLIC_DIR, page.slice(1)), 'utf8'));
      for (const m of html.matchAll(/<script[^>]+src=["'](\/js\/[^"'?#]+\.js)/g)) {
        queue.push([page, m[1]]);
      }
      for (const m of html.matchAll(/(?:from|import\s*\()\s*["'](\/js\/[^"'?#]+\.js)/g)) {
        queue.push([page, m[1]]);
      }
    }

    const visited = new Set();
    const missing = new Map();

    while (queue.length > 0) {
      const [origin, webPath] = queue.shift();
      if (visited.has(webPath)) continue;
      visited.add(webPath);

      if (!staticAssets.has(webPath)) {
        if (!missing.has(webPath)) missing.set(webPath, []);
        missing.get(webPath).push(origin);
      }

      const filePath = path.join(PUBLIC_DIR, webPath.slice(1));
      if (!fs.existsSync(filePath)) continue;
      const src = stripComments(fs.readFileSync(filePath, 'utf8'));

      // Statisk import/export ... from '...' og dynamisk import('...')
      const patterns = [
        /(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/g,
        /import\s*\(\s*["']([^"']+)["']\s*\)/g,
      ];
      for (const pattern of patterns) {
        for (const m of src.matchAll(pattern)) {
          const target = resolveModulePath(webPath, m[1]);
          if (target && target.startsWith('/js/')) {
            queue.push([webPath, target]);
          }
        }
      }
    }

    expect(visited.size).toBeGreaterThan(20);
    const details = [...missing.entries()].map(([mod, refs]) => `${mod} (brukt av ${refs.join(', ')})`);
    expect(details, `ES-modular manglar i STATIC_ASSETS:\n${details.join('\n')}`).toEqual([]);
  });

  it('refererer berre til lokale filer som faktisk finst på disk', () => {
    const missing = [];
    for (const asset of new Set([...staticAssets, ...optionalAssets])) {
      if (asset === '/') continue;
      const filePath = path.join(PUBLIC_DIR, asset.slice(1));
      if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
        missing.push(asset);
      }
    }
    expect(missing.sort(), `Filer i sw.js finst ikkje på disk: ${missing.join(', ')}`).toEqual([]);
  });
});
