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

  it('5. map-tiles.js har strengt leverandørskille utan kryssleverandør-fallback mellom Kartverket og OSM', () => {
    const mapTilesJs = fs.readFileSync(path.resolve(__dirname, '../../public/js/map-tiles.js'), 'utf-8');
    expect(mapTilesJs).toContain('getProviderForTemplate');
    expect(mapTilesJs).toContain('PASSIVE_TILE_CACHE_NAME');
    expect(mapTilesJs).not.toContain('_syncFallbackAttribution');
    expect(mapTilesJs).not.toContain('_clearFallbackAttributions');
    expect(mapTilesJs).not.toContain('onFallbackSource');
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

  it('8. map.html viser #offline-area-panel med flistal/flistak-varsel, legg #map-top-progress over modal-backdrop og har rydda daud kode', () => {
    expect(mapHtml).toContain('id="offline-area-panel"');
    expect(mapHtml).toContain('id="offline-area-dims"');
    expect(mapHtml).toContain('id="offline-area-limit-msg"');
    expect(mapHtml).toMatch(/\.map-top-progress\s*\{[^}]*z-index:\s*3600;/s);
    expect(mapHtml).not.toContain('id="map-clear-offline-confirm-modal"');
    expect(mapHtml).not.toContain('.tile-download-progress {');
    expect(mapJs).not.toContain("getElementById('tile-download-progress')");
    expect(mapJs).not.toContain("getElementById('map-sync-offline-btn')");
    expect(mapJs).toContain('if (!downloadedAreasModalBackdrop || isDownloadingArea) return;');
  });

  it('9. felt-layout.js og map.js oppdaterer synleg kreditering for aktivt lag ved modusbyte utan kryssleverandør-hooks', () => {
    const feltLayoutJs = fs.readFileSync(path.resolve(__dirname, '../../public/js/felt-layout.js'), 'utf-8');
    expect(feltLayoutJs).toContain('updateMiniMapBaseLayerUi(resolvedName)');
    expect(feltLayoutJs).not.toContain('onFallbackSource');
    expect(feltLayoutJs).not.toContain('_clearFallbackAttributions');
    expect(mapJs).toMatch(/updateMapAttribution\(activeBaseLayerName\);\s*activeBaseLayer\.redraw\(\)/);
    expect(mapJs).not.toContain('_clearFallbackAttributions');
  });

  it('10. startOfflineAreaDownload() sjekkar abort før lagring og refreshSingleOfflineAreaTiles() blokkerer tile_cap og krev >= 95 % cacha før TTL-nullstilling', () => {
    expect(mapJs).toContain('fetchAoSitesByBounds(targetBounds, false, signal ? { signal } : {})');
    expect(mapJs).toMatch(/if \(signal\?\.aborted \|\| tileResult\?\.aborted\)[\s\S]*?return;[\s\S]*?saveOfflineAreaLocations\(/);
    expect(mapJs).toContain("if (limits.reason === 'tile_cap')");
    expect(mapJs).toContain("t('map.offline.refresh_over_tile_cap'");
    expect(mapJs).toContain('Math.ceil(result.total * 0.95)');
  });

  it('11. main.js oppdaterer #offline-expired-alert på pageshow og visibilitychange og kallar tilpassHeader ved asynkron synlegheitsendring', () => {
    const mainJs = fs.readFileSync(path.resolve(__dirname, '../../public/js/main.js'), 'utf-8');
    expect(mainJs).toContain("import { tilpassHeader } from './header-plass.js';");
    expect(mainJs).toContain('oppdaterHeaderPlass();');
    expect(mainJs).toMatch(/window\.addEventListener\('pageshow'[\s\S]*?oppdaterUtloptKartVarsel\(\)/);
    expect(mainJs).toMatch(/document\.addEventListener\('visibilitychange'[\s\S]*?oppdaterUtloptKartVarsel\(\)/);
  });
});

