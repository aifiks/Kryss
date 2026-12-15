---
name: kart-synkronisering
description: Reglar for at fullskjermkartet (map.js) og minikartet (felt-layout.js / location.js) alltid skal visa nøyaktig dei same lokalitetane, bruka same felles cache-/synkroniseringslogikk og oppdaterast samstundes ved endringar.
user-invocable: true
---

# Kartsynkronisering: Fullskjermkartet og minikartet (Kryss)

Fullskjermkartet (`public/map.html` / `public/js/map.js`) og minikartet (`public/index.html` / `public/js/felt-layout.js` / `public/js/location.js`) skal **alltid** vera synkroniserte og visa nøyaktig dei same lokalitetane for brukaren.

## Ufråvikelege krav

1. **Same felles datakjelde og cache-logikk:**
   - Begge kart skal lesa eigne private lokalitetar frå same felles funksjon og mellomlager (`getCachedPrivateSites()` / `ao_private_sites` i `public/js/api.js` og `mergeAoSitesWithPrivateCache()` i `public/js/location.js`) for både punkt og polygon.
   - Verken fullskjermkartet eller minikartet skal halda på eigne private lokalitetar i separate lister som ikkje blir rydda ved synk.

2. **Full opprydding ved synkronisering (`/api/ao-private-sites`):**
   - Når `fetchAndCachePrivateSites()` i `public/js/api.js` får eit gyldig svar frå `/api/ao-private-sites`, skal alle synkroniserte private lokalitetar (`id > 0`) som ikkje lenger finst i svaret frå AO fjernast frå:
     - `localStorage` (`ao_private_sites` og `ao_egne_raw_v1`),
     - IndexedDB og minne-cache (`pruneDeletedPrivateOfflineLocations()` i `public/js/offline-db.js`),
     - minikartet sine interne lister (`cachedOfflineSites`, `appState.currentAoSites`, `appState.lastBboxSites`, `appState.unfilteredAoSites`), og
     - eventuelle mellombelse markørar (`labelMarkers` i `map.js`).
   - Usende lokalitetar oppretta lokalt (`id < 0` med `newSiteInfo`) skal alltid takast vare på gjennom synkroniseringa heilt til dei får ein ekte `siteId` via `createdSites`.

3. **Samstundes gjenoppteikning i begge kart:**
   - Ved kvar endring i `ao_private_sites` (via `fetchAndCachePrivateSites()` eller `createdSites` i `export-operations.js`) skal `ao:private-sites-updated` sendast.
   - Både fullskjermkartet (`map.js`), minikartet (`felt-layout.js`) og lokalitetsdropdownen (`main.js`) skal lytta på `ao:private-sites-updated`, tømma karta sine lag (`miniMapAllSitesLayer.clearLayers()` / `renderSites`) og teikna opp på nytt straks.
   - Minikartet skal òg synkronisera og teikna opp på nytt ved tilbake-navigering og fane-aktivering (`pageshow` og `visibilitychange`).

4. **Nullstilling av aktivt valt sletta lokalitet:**
   - Når private lokalitetar blir synkroniserte (ved oppstart, `pageshow`, `visibilitychange` og retur frå fullskjermkartet), skal det kontrollerast om den aktivt valde lokaliteten i `appState` (`placeId > 0`, merkt `isPrivate` / tidlegare lagra i `ao_private_sites`) er sletta frå svaret frå serveren.
   - Dersom han er sletta, skal aktivt lokalitetsval nullstillast (`currentPlaceName = ''`, `currentPlaceId = null`, `currentPlaceCoords = null`), markør/polygon for valt lokalitet i minikartet fjernast (`miniMapSiteLayer.clearLayers()`), lokalitetsfeltet i UI tømast og tilstanden lagrast (`saveState()`).
   - Ålmenne lokalitetar frå LocationDB og usende lokale lokalitetar (`placeId < 0` med `newSiteInfo`) skal aldri nullstillast ved denne sjekken.
