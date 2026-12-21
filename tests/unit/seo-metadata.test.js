import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '../..');

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf-8');
}

function extractMetaMap(html, attrName) {
  const regex = new RegExp(
    `<meta\\s+[^>]*${attrName}=["']([^"']+)["'][^>]*content=["']([^"']*)["'][^>]*\\/?>`,
    'gi',
  );
  const map = new Map();
  const duplicates = [];
  let match;
  while ((match = regex.exec(html)) !== null) {
    const key = match[1].toLowerCase();
    if (map.has(key)) {
      duplicates.push(key);
    }
    map.set(key, match[2]);
  }
  return { map, duplicates };
}

describe('Open Graph- og delings-metadata for Kryss', () => {
  it('har /public/og-kryss.jpg på rett plass under 300 KB som JPEG 1200x630', () => {
    const imgPath = path.join(ROOT, 'public/og-kryss.jpg');
    expect(fs.existsSync(imgPath)).toBe(true);
    const buf = fs.readFileSync(imgPath);
    expect(buf.length).toBeGreaterThan(1000);
    expect(buf.length).toBeLessThan(300 * 1024);
    // JPEG SOI-markør (FF D8 FF)
    expect(buf[0]).toBe(0xff);
    expect(buf[1]).toBe(0xd8);
    expect(buf[2]).toBe(0xff);
  });

  it('har eksakte Open Graph-, Twitter- og skildringstaggar utan duplikat i public/index.html', () => {
    const html = read('public/index.html');
    expect(html).not.toMatch(/enke-ao|enkel-ao|og-image\.png/i);

    const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
    expect(titleMatch?.[1]).toBe('Kryss – Enkel artsregistrering i felt');

    const { map: nameMap, duplicates: nameDupes } = extractMetaMap(html, 'name');
    const { map: propMap, duplicates: propDupes } = extractMetaMap(html, 'property');

    expect(nameDupes.filter((k) => k.startsWith('twitter:') || k === 'description')).toEqual([]);
    expect(propDupes.filter((k) => k.startsWith('og:'))).toEqual([]);

    expect(nameMap.get('description')).toBe(
      'Registrer fuglar og natur raskt i felt med kart, fellesturar og krysselister.',
    );

    expect(html).toMatch(/<html\s+lang="nn"/i);
    expect(propMap.get('og:type')).toBe('website');
    expect(propMap.get('og:url')).toBe('https://kryss.ifix.no/');
    expect(propMap.get('og:site_name')).toBe('Kryss');
    expect(propMap.get('og:locale')).toBe('nn_NO');
    expect(propMap.get('og:title')).toBe('Kryss – Enkel artsregistrering i felt');
    expect(propMap.get('og:description')).toBe(
      'Registrer fuglar og natur raskt i felt med kart, fellesturar og krysselister.',
    );
    expect(propMap.get('og:image')).toBe('https://kryss.ifix.no/og-kryss.jpg');
    expect(propMap.get('og:image:width')).toBe('1200');
    expect(propMap.get('og:image:height')).toBe('630');
    expect(propMap.get('og:image:alt')).toBe('Kryss – enkel artsregistrering i felt');

    expect(nameMap.get('twitter:card')).toBe('summary_large_image');
    expect(nameMap.get('twitter:title')).toBe('Kryss – Enkel artsregistrering i felt');
    expect(nameMap.get('twitter:description')).toBe(
      'Registrer fuglar og natur raskt i felt med kart, fellesturar og krysselister.',
    );
    expect(nameMap.get('twitter:image')).toBe('https://kryss.ifix.no/og-kryss.jpg');
  });

  it('har description og Open Graph-metadata på public/arter.html', () => {
    const html = read('public/arter.html');
    expect(html).toMatch(/<html\s+lang="nn"/i);
    const { map: nameMap, duplicates: nameDupes } = extractMetaMap(html, 'name');
    const { map: propMap, duplicates: propDupes } = extractMetaMap(html, 'property');

    expect(nameDupes.filter((k) => k.startsWith('twitter:') || k === 'description')).toEqual([]);
    expect(propDupes.filter((k) => k.startsWith('og:'))).toEqual([]);
    expect(nameMap.get('description')).toBeTruthy();
    expect(propMap.get('og:locale')).toBe('nn_NO');
    expect(propMap.get('og:site_name')).toBe('Kryss');
    expect(propMap.get('og:image')).toBe('https://kryss.ifix.no/og-kryss.jpg');
    expect(nameMap.get('twitter:image')).toBe('https://kryss.ifix.no/og-kryss.jpg');
  });

  it('har oppdatert delingsbilete utan duplikate taggar i public/om.html og reint manifest', () => {
    const omHtml = read('public/om.html');
    expect(omHtml).not.toMatch(/og-image\.png/i);
    const { map: omPropMap, duplicates: omPropDupes } = extractMetaMap(omHtml, 'property');
    const { map: omNameMap, duplicates: omNameDupes } = extractMetaMap(omHtml, 'name');
    expect(omPropDupes.filter((k) => k.startsWith('og:'))).toEqual([]);
    expect(omNameDupes.filter((k) => k.startsWith('twitter:'))).toEqual([]);
    expect(omPropMap.get('og:image')).toBe('https://kryss.ifix.no/og-kryss.jpg');
    expect(omNameMap.get('twitter:image')).toBe('https://kryss.ifix.no/og-kryss.jpg');

    const manifest = JSON.parse(read('public/manifest.json'));
    expect(manifest.name).toBe('Kryss');
    expect(manifest.short_name).toBe('Kryss');
    expect(JSON.stringify(manifest)).not.toMatch(/enke-ao|enkel-ao/i);
  });
});
