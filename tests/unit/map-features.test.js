import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

describe('Map features: default OSM, dynamic attribution, zoom 15, and GPS recenter button', () => {
  const mapHtmlPath = path.resolve(__dirname, '../../public/map.html');
  const mapJsPath = path.resolve(__dirname, '../../public/js/map.js');

  const mapHtml = fs.readFileSync(mapHtmlPath, 'utf-8');
  const mapJs = fs.readFileSync(mapJsPath, 'utf-8');

  it('1. har satt OpenStreetMap (OSM) som standard aktivt basislag', () => {
    // osmLayer skal legges til map som default i stedet for kartverketTopoLayer
    expect(mapJs).toContain('osmLayer.addTo(map);');
    // OpenStreetMap skal være listet i L.control.layers
    expect(mapJs).toContain("'OpenStreetMap': osmLayer");
  });

  it('2. har dynamisk attribusjon og fjerner Kartverket fra OSM-laget', () => {
    // osmLayer skal kun ha OpenStreetMap-attribusjon, IKKE Kartverket
    const osmLayerDef = mapJs.match(/const osmLayer = createCachedTileLayer\([\s\S]*?\);/);
    expect(osmLayerDef).not.toBeNull();
    expect(osmLayerDef[0]).toContain('OpenStreetMap');
    expect(osmLayerDef[0]).not.toContain('Kartverket');

    // map.html skal skjule map-corner-attribution som standard
    expect(mapHtml).toContain('id="map-corner-attribution" style="display:none;"');

    // map.js skal oppdatere attribusjonen ved bytte av lag
    expect(mapJs).toContain("map.on('baselayerchange'");
    expect(mapJs).toContain('updateMapAttribution');
  });

  it('3. har satt geolocation zoomnivå til 17', () => {
    expect(mapJs).toContain('const GEOLOCATION_ZOOM_LEVEL = 17;');
    expect(mapJs).toContain('GEOLOCATION_ZOOM_LEVEL');
  });

  it('4. har flytende GPS-resentreringsknapp i HTML og tilhørende logikk i JS', () => {
    // Knappen skal finnes i HTML
    expect(mapHtml).toContain('id="gps-recenter-btn"');
    expect(mapHtml).toContain('class="gps-recenter-btn"');

    // CSS-styling skal være definert
    expect(mapHtml).toContain('.gps-recenter-btn {');

    // JS skal ha recenterToGps og koble til knappen
    expect(mapJs).toContain('function recenterToGps()');
    expect(mapJs).toContain("document.getElementById('gps-recenter-btn')");
    expect(mapJs).toContain("gpsRecenterBtn.addEventListener('click'");
  });

  it('5. har robust vis/skjul navn med CSS-klasse og tvungen lukking ved zoom/klynging', () => {
    // map.html skal ha CSS-regel som skjuler .site-label når .map-hide-labels er aktiv
    expect(mapHtml).toContain('#map.map-hide-labels .site-label');
    expect(mapHtml).toContain('display: none !important;');

    // map.js skal styre synlegheit via CSS-klassa map-hide-labels utan closeTooltip/openTooltip-løkker
    expect(mapJs).toContain('applyLabelsVisibilityDom');
    expect(mapJs).toContain('enforceLabelsVisibility');
    expect(mapJs).not.toContain('marker.openTooltip()');
    expect(mapJs).not.toContain('marker.closeTooltip()');
    expect(mapJs).toContain("map.on('zoomend', enforceLabelsVisibility);");
  });

  it('6. plasserer kartkreditering oppe til venstre og sorterer høyre kontrollstabel nederst-til-øverst', () => {
    // Kreditering oppe til venstre
    expect(mapJs).toContain("L.control.attribution({ position: 'topleft' })");
    expect(mapHtml).toMatch(/\.map-corner-attribution\s*\{[^}]*top:/s);
    expect(mapHtml).toMatch(/\.map-corner-attribution\s*\{[^}]*left:/s);

    // Kontrollstabel på høyre kant — DOM-rekkefølge (øverst til nederst) er speilvendt av nederst-til-øverst:
    // ny lokalitet -> kartlagsvelger -> lukk fullskjermkart -> posisjonsoppdatering -> kartzoom -> skjul navn -> offline-område
    const idsTopToBottom = [
      'id="add-site-fab"',
      'id="map-slot-layers"',
      'id="map-back-btn"',
      'id="gps-recenter-btn"',
      'id="map-slot-zoom"',
      'id="toggle-labels-btn"',
      'id="offline-area-controls"',
    ];
    const positions = idsTopToBottom.map((needle) => mapHtml.indexOf(needle));
    positions.forEach((pos, idx) => {
      expect(pos, `Mangler ${idsTopToBottom[idx]} i map.html`).toBeGreaterThan(-1);
      if (idx > 0) {
        expect(pos, `${idsTopToBottom[idx]} skal ligge under ${idsTopToBottom[idx - 1]}`).toBeGreaterThan(positions[idx - 1]);
      }
    });

    // Attende-knappen skal vera erstattaren med minimeringsikon (piler innover mot senter)
    expect(mapHtml).toContain('class="map-collapse-btn" id="map-back-btn"');
    expect(mapHtml).toContain('.map-collapse-btn {');
    expect(mapHtml).toContain('d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7"');
    expect(mapHtml).toContain('data-i18n-attr="title:map.close_fullscreen,aria-label:map.close_fullscreen"');
    expect(mapHtml).not.toContain('data-i18n="settings.back_link"');
  });

  it('7. sorterer radiuslokaliteter nederst, polygoner i midten og punktlokaliteter øverst via egne kart-panes', () => {
    expect(mapJs).toContain("const siteRadiusPane = map.createPane('siteRadiusPane')");
    expect(mapJs).toContain('siteRadiusPane.style.zIndex = 390');
    expect(mapJs).toContain("const sitePolygonPane = map.createPane('sitePolygonPane')");
    expect(mapJs).toContain('sitePolygonPane.style.zIndex = 410');
    expect(mapJs).toContain("pane: 'sitePolygonPane'");
    expect(mapJs).toContain("pane: 'siteRadiusPane'");
  });

  it('8. bevarer sentrering og zoom fra minikartet uten å panorere automatisk til GPS ved åpning', () => {
    expect(mapJs).toContain('const initialMapCenter = initialView || userPosition;');
    expect(mapJs).toContain('const map = initMap(initialMapCenter);');

    const updateUserPosMatch = mapJs.match(/function updateUserPositionOnMap\([\s\S]*?\n\}/);
    expect(updateUserPosMatch).not.toBeNull();
    expect(updateUserPosMatch[0]).not.toContain('map.setView');
    expect(updateUserPosMatch[0]).not.toContain('map.flyTo');
  });

  it('9. plasserer meldinga «Din posisjon er ikkje tilgjengeleg» midtjustert like under kartkrediteringa (OSM/Kartverket)', () => {
    expect(mapHtml).toMatch(
      /<div class="map-top-left-banners" id="map-top-left-banners">[\s\S]*?<div class="missing-location-banner" id="missing-location-banner"/
    );
    expect(mapHtml).toMatch(
      /\.map-top-left-banners\s*\{[^}]*top:\s*calc\(38px[^}]*left:\s*50%;[^}]*transform:\s*translateX\(-50%\);[^}]*align-items:\s*center;/s
    );
    expect(mapHtml).toMatch(/\.missing-location-banner\s*\{[^}]*text-align:\s*center;/s);
    expect(mapHtml).not.toMatch(/\.missing-location-banner\s*\{[^}]*bottom:\s*48px;/s);
    expect(mapJs).toContain('function syncTopLeftBannersPosition()');
    expect(mapJs).toContain('requestAnimationFrame(syncTopLeftBannersPosition);');
  });

  it('10. gjer fyllet på radiuslokalitetar heilt gjennomsiktig med fillOpacity: 0 (ikkje fill: false)', () => {
    const radiusMatch = mapJs.match(/const radiusCircle = L\.circle\([\s\S]*?\)\.addTo\(siteShapesGroup\)/);
    expect(radiusMatch).not.toBeNull();
    expect(radiusMatch[0]).toContain('fillOpacity: 0');
    expect(radiusMatch[0]).not.toContain('fill: false');
    expect(radiusMatch[0]).toContain('fillColor: polygonColor');
  });

  it('11. fjernar den grøne haka ved offline-boksen og viser «Last ned område»-knapp til venstre ovanfor målestokken på linje med «Skjul namn»', () => {
    expect(mapHtml).not.toContain('offline-check-btn');
    expect(mapHtml).not.toContain('offline-check-hit');
    expect(mapJs).not.toContain('createOfflineCheckMarker');
    expect(mapJs).not.toContain('offline-check-download-btn');

    expect(mapHtml).toContain('id="download-offline-area-btn"');
    expect(mapHtml).toContain('Last ned område');
    expect(mapHtml).toMatch(
      /\.offline-download-action-btn\s*\{[^}]*bottom:\s*calc\(68px[^}]*left:\s*10px;[^}]*max-width:\s*calc\(100vw - 172px\);/s
    );
    expect(mapHtml).toMatch(
      /body\[data-hand="left"\]\s+\.offline-download-action-btn\s*\{[^}]*left:\s*auto;[^}]*right:\s*10px;/s
    );
    expect(mapHtml).not.toContain('body.offline-select-active');
    expect(mapJs).not.toContain('offline-select-active');
    expect(mapJs).toContain("downloadOfflineBtn.style.display = 'inline-flex'");
    expect(mapJs).toContain("downloadOfflineBtn.style.display = 'none'");
    expect(mapJs).toContain("downloadOfflineBtn.addEventListener('click', startOfflineAreaDownload)");
  });

  it('12. brukar i18n for offline-nedlastingsvarsel og fjernar den gamle «Skjul lokalitetar»-knappen', () => {
    expect(mapJs).toContain("t('map.offline.download_blocked')");
    expect(mapJs).not.toContain('Kan ikke laste ned kart. Du er offline!');

    expect(mapHtml).not.toContain('id="toggle-offline-markers-btn"');
    expect(mapJs).not.toContain('toggle-offline-markers-btn');
    expect(mapJs).not.toContain('updateOfflineMarkersVisibility');
  });

  it('13. let brukaren oppretta ny privat lokalitet oppå eksisterande polygon, radius, markørar og klynger i pin-drop-modus', () => {
    expect(mapJs).toContain("const pinDropPane = map.createPane('pinDropPane')");
    expect(mapJs).toContain('pinDropPane.style.zIndex = 660');
    expect(mapJs).toContain("pane: 'pinDropPane'");
    expect(mapJs).toContain("container.classList.add('map-pin-drop-mode')");
    expect(mapJs).toContain("container.classList.remove('map-pin-drop-mode')");
    expect(mapJs).toContain('if (pinDropMode) return;');
    expect(mapJs).toContain('if (pinDropMode || !visNavn(visning)) return;');
    expect(mapJs).toContain("if (typeof map.closePopup === 'function') map.closePopup();");
    expect(mapJs).toContain('interactive: false');

    expect(mapHtml).toContain('#map.map-pin-drop-mode .leaflet-siteRadius-pane');
    expect(mapHtml).toContain('#map.map-pin-drop-mode .leaflet-sitePolygon-pane');
    expect(mapHtml).toContain('#map.map-pin-drop-mode .leaflet-marker-pane');
    expect(mapHtml).toContain('#map.map-pin-drop-mode .leaflet-overlay-pane');
    expect(mapHtml).toContain('#map.map-pin-drop-mode .leaflet-userLocation-pane');
    expect(mapHtml).toContain('pointer-events: none !important;');
  });

  it('14. brukar høgare klyngeterskel (maxClusterRadius: 24) så nærliggjande lokalitetar ikkje slår seg saman for tidleg', () => {
    expect(mapJs).toContain('maxClusterRadius: 24');
  });

  it('15. hjelpeteksten for private lokalitetar peikar på den blå +-knappen like over kartlagsknappen i både map.html og i18n', () => {
    const nnJs = fs.readFileSync(path.resolve(__dirname, '../../public/js/i18n/nn.js'), 'utf-8');
    const nbJs = fs.readFileSync(path.resolve(__dirname, '../../public/js/i18n/nb.js'), 'utf-8');

    expect(mapHtml).toContain('trykkja på den blå +-knappen like over kartlagsknappen');
    expect(mapHtml).toContain('trykke på den blå +-knappen like over kartlagsknappen');
    expect(mapHtml).not.toContain('trykkja på + øvst til høgre');
    expect(mapHtml).not.toContain('trykke på + øverst til høyre');

    expect(nnJs).toContain('trykkja på den blå +-knappen like over kartlagsknappen');
    expect(nnJs).not.toContain('trykkja på + øvst til høgre');

    expect(nbJs).toContain('trykke på den blå +-knappen like over kartlagsknappen');
    expect(nbJs).not.toContain('trykke på + øverst til høyre');
  });

  it('16. let minikartet sitt initialView gå framfor data.fokus og lagrar senter og zoom i mapReturnView_v1 ved retur til minikartet', () => {
    expect(mapJs).toContain('if (!isObservationsOverviewMode && !initialView && data.fokus)');
    expect(mapJs).not.toContain('if (!isObservationsOverviewMode && !urlInitialView && data.fokus)');
    expect(mapJs).toContain("const MAP_RETURN_VIEW_KEY = 'mapReturnView_v1';");
    expect(mapJs).toContain('localStorage.setItem(MAP_RETURN_VIEW_KEY, serialized)');
    expect(mapJs).toContain("map.on('zoomend', lagreSistKartSenter);");
    expect(mapJs).toContain("backLinkEl.addEventListener('click', lagreSistKartSenter);");
    expect(mapJs).toContain('isNavigatingAfterSelection = true;');
    expect(mapJs).toContain('localStorage.removeItem(MAP_RETURN_VIEW_KEY);');
  });
});



