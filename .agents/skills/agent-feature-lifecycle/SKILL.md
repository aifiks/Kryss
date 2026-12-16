---
name: feature-lifecycle
description: Orkestrerer heile feature-livssyklusen for Kryss (kryss.ifix.no) — analyse, fasa implementering, code-review, test og deploy til Synology NAS. Bruk for nye features som krev fleire steg.
user-invocable: true
argument-hint: "[feature-skildring]"
---

# Feature-livssyklus – Kryss (`kryss.ifix.no`)

Orkestrerer heile livssyklusen for ein ny feature — frå analyse via fasa implementering til deploya kode. Koordinerer code-review og test i rett rekkjefølgje og sikrar at ingenting blir hoppa over.

Prosjektet er **Kryss** (forka frå `enkel-ao`) — Python 3.12 ThreadingHTTPServer backend, vanilla JS ES6-modular, Docker på Synology DS923+ NAS bak Cloudflare (`kryss.ifix.no`). Offline-first PWA for einhands tommelregistrering av alle artsgrupper i felt, inkludert offline kartcaching og lokal taleattkjenning (`nb-whisper-base-ONNX`). Ver konservativ med endringar i kjerneflyten (registrering, offline-kø, AO-sending).

---

## Språk og stil
- All kommunikasjon, analyse, planlegging, kodekommentarar, loggmeldingar og endringslogg skal førast på **nynorsk med a-infinitiv** og pronomenet **«me»**.

---

## Prosess

### Steg 0: Kontekst-sjekk

Før implementering startar — spør brukaren:

> «Vil du at eg startar i ein ny, tom samtale for å unngå kontekstproblem undervegs?»

Gjer dette alltid dersom featuren involverer fleire fasar eller store filer (`server.py`, `observations.js`, `api_handlers.py`). Lang kontekst kan føra til at tidlegare lesen kode ikkje er tilgjengeleg.

### Steg 1: Analyse

Gjerast i samtalen — ikkje opprett dokument med mindre featuren er kompleks.

1. Les relevant eksisterande kode før du føreslår noko
2. Utrei problemet med minst 2 tilnærmingar
3. Vurder mot prinsippa til prosjektet:
  - Enkel, pragmatisk løysing — ikkje over-engineer
  - Brukast primært med éi hand/tommel på mobil i felt — touch, tommelergonomi, offline-støtte og GPS er kritisk
  - Eksterne API-feil skal gi degradert respons (status 200, tom liste eller lokal kø) — aldri 500
  - Frontend-endringar krev SW-bump (`public/js/version.js` og `CACHE_NAME` i `public/sw.js`)
4. Tilrå éi løysing med grunngjeving
5. **Brukaren MÅ godkjenna retninga** før implementering startar

### Steg 2: Fasa plan

Lag ein fasa plan i samtalen:

- Del opp i logiske fasar (F1, F2, F3...)
- Kvar fase har klare akseptansekriterium
- Typisk faseinndeling:
  - **Backend-endringar** (`server.py`-ruter, `src/`-modular)
  - **Frontend-endringar** (HTML/CSS/JS, offline-lagring, SW-bump ved behov)
  - **Integrasjon og edge cases**
- Marker om SW cache-bump er nødvendig (frontend-endringar = alltid bump)
- Marker om endringar krev mobil-/staging-test før deploy til NAS

**Brukaren MÅ godkjenna planen** før implementering startar.

### Steg 2.5: UX-sjekk (betinga)

Berre dersom featuren rører ved noko brukaren ser:

- Input `font-size` minimum 16px (iOS/Safari zoom-prevention)
- Touch-targets ≥ 44px
- Tommelergonomi: viktige knappar, modalar og stadfestingar («Angre», «Ferdig») ligg i nedre tommelsone og støttar høgre-/venstregrep
- Ny UI fungerer på mobil (320px+)
- CSS-tokens frå `public/css/1-tokens.css` — aldri hardkoda hex (hald på AO-fargekodane for felleslokalitet vs. privat lokalitet vs. GPS-posisjon)
- Nettverksfeil handterast gracefully (degradert respons/offline-kø, ikkje krasj)
- Spinner/feedback ved asynkrone operasjonar

### Steg 3: Implementering per fase

For KVAR fase, gjenta dette mønsteret:

**3a. Implementer**
- Implementer berre det fasen skildrar — ikkje meir
- Nye ruter i `server.py`: legg til i `do_GET`/`do_POST`-blokka
- Eksterne API-feil: alltid `except Exception` med graceful fallback
- SQL i `location_db.py`: alltid parameterisert — aldri f-strings
- Verifiser akseptansekriteriuma

**3b. Code review**
- Spawn `/code-review`-skillen med dei endra filene
- Resultat: GODKJENT / BETINGET GODKJENT / AVVIST
- Ved BETINGET/AVVIST: fiks og send til ny review
- Ikkje gå vidare til neste fase før GODKJENT

**3c. Test**
- Spawn `test`-agenten med feature-namn eller endra filer som argument
- Vel rett nivå (pytest / Playwright) basert på kva som vart endra
- Rapporterer funn — fiksar dei ikkje
- Ved FEILET: fiks og køyr ny test-agent

**3d. Oppsummering**
- Kort notis om kva som vart gjort og eventuelle avvik
- Marker fasen som fullført

**Gjenta 3a–3d for kvar fase.**

### Steg 4: Integrasjon

1. Verifiser at alle fasar fungerer saman (inkludert offline-modus og fleire artsgrupper)
2. Sjekk for regresjonar i tilgrensande funksjonalitet
3. Vurder om endringa er `MINOR` (ny funksjonalitet/artsgruppe) eller `PATCH` (feilretting/UI-justering) — aldri auk `MAJOR` (`0`) automatisk. Oppdater versjonsnummeret synkronisert i `package.json`, `public/js/version.js` og HTML/SW-referansar (`CACHE_NAME` i `public/sw.js`).
4. Legg inn ny oppføring øvst i `CHANGELOG.md` og synkroniser `public/changelog.html` på **nynorsk (med a-infinitiv)** med datoformat `ÅÅÅÅ-MM-DD`, gruppert under `### Lagt til`, `### Endra` og `### Retta` med korte, feltvennlege skildringar.
5. Full testkøyring: `python3 -m pytest --maxfail=3` og `npm test`

### Steg 5: Deploy

1. **Lokal / staging-test først** dersom endringa rører ved:
  - Service Worker, offline-cache eller PWA-manifest
  - AO-innloggingsflyt eller direkteimport
  - Kjerneregistreringsflyt eller ONNX-taleattkjenning
2. **Deploy til Docker på Synology NAS (`kryss.ifix.no`)** via Git- og Docker-oppdateringsskriptet på NAS-en når testane er grøne og brukaren har godkjent.
3. **Verifiser i produksjon:** Sjekk at ny SW-versjon lastast inn reint på mobil og at Cloudflare-cache ikkje serverer gammal HTML/JS.

### Steg 6: Commit

Nynorske commit-meldingar (med a-infinitiv). Temabaserte commits:
1. Backend-implementering
2. Frontend-implementering (dersom separat)
3. Versjonering, endringslogg og testar

**Aldri `Co-Authored-By` i commits.**

---

## Kvalitetsporter

| Port | Kven | Kva |
|------|------|-----|
| Etter analyse | Brukar | Rett forstått? Tilråding fornuftig? |
| Etter plan | Brukar | Fasar OK? Noko manglar? |
| Etter 3b per fase | `code-review` skill | Kodekvalitet, tryggleik, konvensjonar |
| Etter 3c per fase | `test`-agent | Funksjonalitet, offline-flyt, grenseverdiar, regresjon |
| Etter steg 4 | Brukar | Testar og endringslogg OK? Klart for deploy til NAS? |

---

## Anti-patterns

1. **Implementera før analyse**: Les koden først — ikkje gjett
2. **Hoppa over code-review**: Kvar fase MÅ gjennom `/code-review`
3. **Droppa SW-bump**: Frontend-endringar utan bump → brukarar sit på gammal kode
4. **Returnera 500 på ekstern API-feil**: AO og Nominatim kan feila — alltid degrader gracefully og kø lokalt
5. **Over-engineering**: Hobby-prosjekt — enkle, driftssikre løysingar vinn
6. **Implementera utover plan**: Lever det som vart planlagt, ikkje meir