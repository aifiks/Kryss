# Kryss (Artsobservasjoner.no)

Ein offline-first norsk feltapp (PWA) for å registrera observasjonar og senda dei direkte til Artsobservasjoner.no – bygd for einhands tommelbruk på mobil, lokalt kart og lokal taleattkjenning.

**Live:** https://ao.ifix.no

> Byggjer på fri kjeldekode frå [Enkel-AO](https://github.com/kjetil-salo/enkel-ao) av Kjetil Salomonsen.

## Hovudfunksjonar

- **Einhands tommelmodus & eige skjermtastatur:** Optimalisert for mobil i felt med val mellom høgre- og venstrehandsmodus, eige tommeltastatur for raskt artssøk, konfigurerbare aktivitets-pills (0–6), alder/kjønn og eige oppsett for ulike artsgrupper.
- **Minikart & stort interaktivt kart:** Synkronisert minikart på registreringssida og fullskjerms kart (`public/map.html`, Leaflet) med støtte for offentlege lokalitetar, superlokasjonar og eigne private lokalitetar (punkt og polygon).
- **Lokalitetsoppretting & stadnamnforslag:** Nye private lokalitetar kan opprettast lokalt i appen (AO3-først via `siteId: 0` + `newSiteInfo` ved første innsending) med automatiske stadnamnforslag frå AO3 og Kartverket.
- **Offline-first PWA:** Lokal artsliste (`public/data/`), lokal SQLite-lokalitetsbase (`LocationDB`), førehandsnedlasting av offline-kartområde (kartfliser + lokalitetar i IndexedDB) og lokal registreringskø når mobildekning manglar.
- **Lokal taleattkjenning:** Klientbasert taleattkjenning i nettlesaren med `nb-whisper-base-ONNX` (`@huggingface/transformers`) og sesongvekting per artsgruppe (med valfri server-side Gemini-reserve i `src/tale.py`).
- **Fleire artsgrupper:** Støtte for fugl (`/`) og andre artsgrupper som pattedyr (`/arter.html?gruppe=11`) via datadrivne artsgruppelister.
- **AO3-først integrasjon:**
  - Innlogging med e-post mot `mobil.artsobservasjoner.no` (AO3) med automatisk cookie-fornying, og AO2 som reserve ved brukarnamn utan `@`.
  - Direkte publisering med bilete, medobservatørar, prosjekt og skånsam publisering (`/api/ao-import-stream`).
  - Oversikt og redigering av tidlegare sende funn (`/sendt.html`), mine artar (`/mine-arter.html`), varsel og meldingar (`/varsler.html`) samt arbeidsliste-overføring mellom einingar.
- **Feltmodus, etterregistrering, fellestur & deling:**
  - **Felt** (grøn pill) set tidspunktet automatisk til «no»; **Etterregistrering** (raud pill) lèt deg velja dato og eventuelt tidsintervall.
  - **Fellestur** (`/fellestur.html`) for felles turloggbok og **Deling** (`/mine-delinger.html`, `/d/<slug>`) for delbare turstatus-lenkjer utan koordinatar.

## Kom i gang lokalt

1. Sørg for at Python 3.12+ og Node.js 22+ er installerte.
2. Installér Python-avhengigheiter:
   ```bash
   python3 -m pip install -r requirements.txt -r requirements-dev.txt
   ```
3. Start serveren:
   ```bash
   python3 server.py
   ```
4. Opne `http://localhost:3000` i nettlesaren.

Sjå [CLAUDE.md](CLAUDE.md) for detaljert arkitektur, miljøvariablar og vedlikehaldsskript i `tools/`, og [CONTRIBUTING.md](CONTRIBUTING.md) for arbeidsflyt og konvensjonar.

## Testing

Prosjektet har tre testsuitar:

### Python backend-testar (`pytest`)
```bash
python3 -m pytest --maxfail=3
```
Testar API-endepunkt, AO3/AO2-integrasjon, import/publisering, artsdata, tale og lagring.

### JavaScript einingstestar (`vitest`, køyrast frå repo-rota)
```bash
npm test                 # Køyr alle einingstestar i tests/unit/
npm run test:watch       # Watch-modus
npm run test:coverage    # Med dekningsrapport
```

### End-to-end-testar (`playwright`)
```bash
cd tests/e2e_playwright
npm run test:mock        # Køyr mot lokal mock-server
npm test                 # Køyr mot live server på localhost:3000
```

## Personvern

- **Ingen sentral brukarlagring av observasjonar:** Observasjonar og innloggingsøkter blir lagra lokalt i nettlesaren din (`localStorage` / `IndexedDB`) til du sender dei til Artsobservasjoner.no eller tømer lista.
- Serveren fungerer som proxy mot Artsobservasjoner, Kartverket og Nominatim (med valfri, anonymisert statistikk og brukarinnsendte tilbakemeldingar/delingslenkjer).

## Drift og deploy

Kryss køyrer i Docker (`Dockerfile`, `docker-compose.yml`) på Synology DS923+ NAS bak Cloudflare (`ao.ifix.no`), med helsesjekk på `/health`.

## Versjon og endringslogg

Appen følgjer Semantic Versioning (`0.MINOR.PATCH`). Sjå [CHANGELOG.md](CHANGELOG.md) og [public/changelog.html](public/changelog.html) for gjeldande versjon og full historikk.

## Lisens

Dette prosjektet er lisensiert under MIT-lisensen. Sjå [LICENSE](LICENSE) for detaljar.

---

**Utvikla og drifta av Espen Bore Hollund** | Byggjer på [Enkel-AO](https://github.com/kjetil-salo/enkel-ao) av Kjetil Salomonsen | © 2026
