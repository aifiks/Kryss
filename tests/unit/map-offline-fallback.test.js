import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

describe('Map & Service Worker offline resilience for Leaflet', () => {
  const mapHtmlPath = path.resolve(__dirname, '../../public/map.html');
  const mapJsPath = path.resolve(__dirname, '../../public/js/map.js');
  const swJsPath = path.resolve(__dirname, '../../public/sw.js');

  const mapHtml = fs.readFileSync(mapHtmlPath, 'utf-8');
  const mapJs = fs.readFileSync(mapJsPath, 'utf-8');
  const swJs = fs.readFileSync(swJsPath, 'utf-8');

  it('1. sw.js forhåndslaster Leaflet og MarkerCluster i STATIC_ASSETS', () => {
    expect(swJs).toContain("'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'");
    expect(swJs).toContain("'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css'");
    expect(swJs).toContain("'https://unpkg.com/leaflet.markercluster@1.5.3/dist/leaflet.markercluster.js'");
    expect(swJs).toContain("'https://unpkg.com/leaflet.markercluster@1.5.3/dist/MarkerCluster.css'");
  });

  it('2. sw.js har nettverksfallback i handleExternalAssetFetch i offline-modus', () => {
    expect(swJs).toContain('handleExternalAssetFetch');
    // Skal forsøke fetch dersom cachen mangler ressursen
    expect(swJs).toMatch(/handleExternalAssetFetch[\s\S]*?mode === 'offline'[\s\S]*?fetch\(request\)/);
  });

  it('3. map.html har inline fallback til cdnjs hvis unpkg feiler', () => {
    expect(mapHtml).toContain("typeof L === 'undefined'");
    expect(mapHtml).toContain('cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.js');
    expect(mapHtml).toContain('cdnjs.cloudflare.com/ajax/libs/leaflet.markercluster/1.5.3/leaflet.markercluster.js');
  });

  it('4. map.js har guard mot manglende L i initMap og startMapUI', () => {
    expect(mapJs).toContain("typeof L === 'undefined'");
    expect(mapJs).toContain('function startMapUI()');
    expect(mapJs).toContain('Kunne ikke laste kartet');
  });

  it('5. map-tiles.js blandar ikkje Kartverket og OpenStreetMap stille ved fallback', () => {
    const mapTilesJs = fs.readFileSync(path.resolve(__dirname, '../../public/js/map-tiles.js'), 'utf-8');
    expect(mapTilesJs).toContain('getProviderForTemplate');
    expect(mapTilesJs).toContain('addAttribution');
    expect(mapTilesJs).toContain('removeAttribution');
    expect(mapTilesJs).toContain('PASSIVE_TILE_CACHE_NAME');
  });

  it('6. vilkar.html, om.html, index.html og arter.html har påkravd kartlisens og kreditering', () => {
    const vilkarHtml = fs.readFileSync(path.resolve(__dirname, '../../public/vilkar.html'), 'utf-8');
    const omHtml = fs.readFileSync(path.resolve(__dirname, '../../public/om.html'), 'utf-8');
    const indexHtml = fs.readFileSync(path.resolve(__dirname, '../../public/index.html'), 'utf-8');
    const arterHtml = fs.readFileSync(path.resolve(__dirname, '../../public/arter.html'), 'utf-8');

    for (const doc of [vilkarHtml, omHtml]) {
      expect(doc).toContain('https://www.kartverket.no/');
      expect(doc).toContain('https://creativecommons.org/licenses/by/4.0/');
      expect(doc).toContain('Geovekst');
      expect(doc).toContain('https://opendatacommons.org/licenses/odbl/');
    }
    expect(indexHtml).toContain('id="create-site-map-attr"');
    expect(arterHtml).toContain('id="create-site-map-attr"');
    expect(indexHtml).toContain('id="offline-expired-alert"');
    expect(arterHtml).toContain('id="offline-expired-alert"');
  });

  it('7. refreshSingleOfflineAreaTiles lukkar «Nedlasta område»-vindauget med ein gong så toppvisaren og Avbryt-knappen blir skarpe', () => {
    expect(mapJs).toMatch(/async function refreshSingleOfflineAreaTiles\(area\)\s*\{[\s\S]*?closeDownloadedAreasModal\(\);[\s\S]*?setTileDownloadProgressVisible\(true/);
  });
});
