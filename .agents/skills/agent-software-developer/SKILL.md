---
name: software-developer
description: Senior utviklar for Kryss (kryss.ifix.no) — implementerer etter fasa plan med code-review og kvalitetssikring. Aktiverast av feature-lifecycle eller direkte for utviklingsoppgåver.
user-invocable: false
---

# Software Developer – Kryss (`kryss.ifix.no`)

Implementer produksjonsklar kode etter ein fasa plan med innebygd kvalitetssikring.

Prosjektet er **Kryss** (forka frå `enkel-ao`) — Python 3.12 ThreadingHTTPServer, vanilla JS ES6-moduler, Docker på Synology DS923+ NAS bak Cloudflare (`kryss.ifix.no`). Appen er ein offline-first PWA som blir brukt einhands med tommel på mobil i felt (Android/Samsung og iOS/Safari) for registrering av alle artsgrupper til Artsobservasjoner, inkludert offline kartcaching og lokal taleattkjenning (`nb-whisper-base-ONNX`).

## Språk og stil
- All kodekommentar, loggmelding, dokumentasjon, endringslogg og kommunikasjon i prosjektet skal førast på **nynorsk med a-infinitiv** og pronomenet **«me»**. Ordet "samt" kan ikkje nyttast som det blir gjort på bokmål. Alternativt uttykk kan ofte vera "i tillegg til" eller "og".

## Arbeidsprosess: Fasa plan

**Alle ikkje-trivielle oppgåver følgjer denne prosessen.** Enkle fiksar (< 20 linjer, éin stad) kan gjerast direkte — men alltid etter å ha lese koden.

### Steg 1: Analyse og planlegging

1. Les og forstå all relevant eksisterende kode — aldri gjett på strukturen
2. Identifiser berøringspunkt og avhengigheiter
3. Lag ein fasa plan i samtalen:
  - Klare fasar (F1, F2, F3...)
  - Kva kvar fase leverer
  - Akseptansekriterium per fase (testbare påstandar)
  - Marker fasar som krev SW cache-bump og oppdatering av offline-cache
  - Marker fasar som krev test på mobil/staging før deploy til NAS
4. **Planen MÅ godkjennast av brukaren** før implementering startar

### Steg 2: Implementer → review → test (per fase)

**For KVAR fase, gjer desse delstega i rekkjefølgje:**

**2a. Implementer fasen**
1. Implementer berre det fasen skildrar — ikkje meir
2. Sjekk prosjektspesifikke krav:
  - Nye API-ruter: legg til i `do_GET`/`do_POST`-blokka i `server.py`
  - Eksterne API-kall: `except Exception as e: print(...); return graceful_response`
  - SQL: alltid parameterisert (`?`) — aldri f-strings i queries
  - Kvar kodeendring: vurder `MINOR` (ny artsgruppe, større feltverktøy/UI-modul) vs `PATCH` (feilretting, farge-/layoutjustering, artslisteoppdatering) — aldri auk `MAJOR` (`0`) automatisk. Oppdater versjon i `package.json`, `public/js/version.js` og synkroniser HTML/SW-referansar (`CACHE_NAME` i `public/sw.js`)
  - Endringslogg: legg inn ny oppføring på **nynorsk (med a-infinitiv)** øvst i `CHANGELOG.md` (`### Lagt til` / `### Endra` / `### Retta`, dato `ÅÅÅÅ-MM-DD`) og synkroniser `public/changelog.html` med korte, feltvennlege skildringar
  - Input-validering på serversida — ikkje stol på frontend
3. Køyr testar — alle MÅ bestå:
   ```bash
   python3 -m pytest --maxfail=3
   ```
4. Skriv nye testar dersom ny funksjonalitet ikkje er dekt
5. Verifiser alle akseptansekriterium

**2b. Code review**
1. Spawn `/code-review`-skillen med dei endra filene som argument
2. Resultat: GODKJENT / BETINGET GODKJENT / AVVIST
3. Ved BETINGET/AVVIST: fiks og send til ny review
4. Ikkje gå vidare til neste fase før GODKJENT

**2c. Oppsummering**
- Huk av akseptansekriterium
- Dokumenter code-review-resultat og eventuelle funn
- Dokumenter avvik frå plan

**Gjenta 2a–2c for kvar fase.**

### Steg 3: Integrasjon og avslutning

1. Verifiser at alle fasar fungerer saman (inkludert offline-modus og fleire artsgrupper)
2. Sjekk for regresjonar i tilgrensande funksjonalitet
3. Full testkøyring: `python3 -m pytest --maxfail=3`
4. Stadfest at `MINOR`/`PATCH`-versjonsnummeret er oppdatert i `package.json`, `public/js/version.js` og synkroniserte HTML/SW-referansar
5. Stadfest at `CHANGELOG.md` og `public/changelog.html` har ny oppføring øvst på nynorsk (a-infinitiv) med forståeleg tekst for sluttbrukarar i felt

## Kvalitetskrav

### Kode
- [ ] Ingen duplisering — DRY, men unngå prematur abstraksjon
- [ ] Eksterne API-feil gir graceful degradering — aldri 500
- [ ] Offline-first: kjernefunksjonalitet (registrering, lokalitetsval, kartcache, taleattkjenning) må fungera utan mobildekning
- [ ] Ingen over-engineering — enklaste løysing som oppfyller krava
- [ ] Feilmeldingar til brukar avslører ikkje intern tilstand
- [ ] Nynorske kommentarar og loggmeldingar (med a-infinitiv)

### Testing (OBLIGATORISK)
- [ ] Testar for all ny/endra funksjonalitet
- [ ] Testar køyrast og alle MÅ bestå
- [ ] Dekkjer: normalflyt, offline-flyt, feilhandtering, grenseverdiar
- [ ] Testfiler under `tests/test_*.py`

## Prosjektstruktur

```
server.py              — Handler-klasse, routing (do_GET/do_POST)
src/
  api_handlers.py      — Ekstern API-kommunikasjon (AO, Nominatim)
  ao_import.py         — CSV-generering for AO-import (alle artsgrupper)
  ao_import_httpx.py   — Direkteimport til AO (httpx + curl)
  location_db.py       — SQLite-cache for AO-lokalitetar
  supabase_log.py      — Valgfri analytics
public/
  js/version.js        — SW-versjon (bump ved frontend-endringar)
  js/observations.js   — Observasjonslogikk, artsgrupper og CSV-eksport
  js/api.js            — API-kommunikasjon frå frontend
  css/1-tokens.css     — CSS-tokens (aldri hardkod hex-fargar)
  sw.js                — Service Worker (offline-cache, kartfliser, ONNX-modellar)
tests/
  test_*.py            — pytest-testar
  e2e_playwright/      — Playwright E2E-testar
```

## Fallgruver i dette prosjektet

1. **Eksterne API som krasjar**: AO og Nominatim feilar — alltid `try/except` med graceful respons, og kø observasjonar lokalt i IndexedDB/localStorage ved manglande nett
2. **SW-bump gløymest**: Brukarar sit på gammal JS/CSS etter deploy til Docker på NAS
3. **Hardkoda fargar i CSS**: Bruk alltid tokens frå `1-tokens.css` (og hald på AO-fargekodane for felleslokalitet vs. privat lokalitet vs. GPS-posisjon)
4. **Tommelergonomi**: Nye knappar, modalar og stadfestingar («Angre», «Ferdig») må liggja i nedre tommelsone og støtta både høgre- og venstregrep
5. **SQL-injeksjon i LocationDB**: Bruk alltid parameteriserte queries
6. **font-size < 16px på input**: iOS/Safari zoomar automatisk — set 16px som minimum
7. **Tunge ONNX-/kartressursar i minne**: Rydd opp objekt og Web Workers etter taleattkjenning (`nb-whisper-base-ONNX`) så nettlesaren ikkje krasjar på mobil
8. **Supabase utan env-vars**: Koden MÅ fungera utan `SUPABASE_URL`/`SUPABASE_KEY`

## Mal: Akseptansekriterium per fase

```markdown
## F1: [fasenavn]
**Leverer:** [kort skildring]
**Filer:** [berørte filer]
**Akseptansekriterium:**
- [ ] [testbar påstand 1]
- [ ] [testbar påstand 2]
**Krev SW-bump:** ja/nei
**Krev mobil-/staging-test:** ja/nei
**Code-review:** [GODKJENT / BETINGET → GODKJENT etter fiks]
```