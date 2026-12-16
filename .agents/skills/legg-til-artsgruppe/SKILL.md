---
name: legg-til-artsgruppe
description: Rettleiing og sjekkliste for å leggja til og aktivera nye artsgrupper i Kryss (utover fugl og pattedyr). Bruk når brukaren vil støtta ei ny artsgruppe som sommarfuglar, karplantar, sopp, amfibium/krypdyr eller fisk.
user-invocable: true
argument-hint: "[artsgruppe eller speciesGroupId]"
---

# Legg til ny artsgruppe – Kryss (`kryss.ifix.no`)

Steg-for-steg-guide for å leggja til ei ny artsgruppe i **Kryss** utan å røra fugleflyten (`index.html`/`main.js`) eller duplisera frontend-/backend-kode.

## Språk og stil
- All rettleiing, planlegging, kodekommentarar, loggmeldingar og endringslogg skal førast på **nynorsk med a-infinitiv** og pronomenet **«me»** (med unntak av kanoniske AO-verdiar som må sendast som bokmål mot Artsobservasjoner).

## Arkitekturoversikt

**Kryss** skil mellom:
- **Fugl (`speciesGroupId = "8"`):** Eiga optimalisert side (`public/index.html` + `public/js/main.js`) med offentlege lokalitetar, lokal fuglebase (`LocationDB`) og offline fugleliste.
- **Alle andre artsgrupper (`speciesGroupId != "8"`):** Handterast av éi felles, datadriven side (`public/arter.html` + `public/js/arter.js` + `public/js/gruppe-skjema.js`), med berre brukaren sine eigne private lokalitetar (`current_private_place_v1`) og delt komplett observasjonsliste (`fugleobservasjoner_v1`).
- **Éi kjelde til sanning:** `public/data/artsgrupper/index.json` lesast av både backend (`src/species_groups.py`) og frontend (`loadSpeciesGroupsIndex()` i `public/js/api.js`, header-veljaren i `public/js/species-group-nav.js` og innstillingar i `public/settings.html`).

---

## Steg 1: Finn `speciesGroupId` og hent verdilister frå AO3

Hent aldri verdilister per brukarførespurnad. Køyr synkverktøyet lokalt éin gong før release:

```bash
# 1. List alle tilgjengelege artsgruppe-ID-ar og antal val frå AO3 GetAllLists
python3 tools/sync_species_group_lists.py --list

# 2. Førehandsvis (dry-run) for ønskt artsgruppe-ID (t.d. 14 for sommarfuglar)
python3 tools/sync_species_group_lists.py --group <ID> --dry-run

# 3. Skriv public/data/artsgrupper/gruppe_<ID>.json
python3 tools/sync_species_group_lists.py --group <ID>
```

Sjekk den genererte fila `public/data/artsgrupper/gruppe_<ID>.json`:
- `activities` — aktivitetar (med `value`, `label`, `category`; ID `'23'` markerast `selected: true` dersom ho finst)
- `stages` — alder/stadium (t.d. `Imago`, `Larve`, `Blomstrende`)
- `genders` — kjønn (tom liste for t.d. karplantar/sopp → feltet skjulast automatisk av `gruppe-skjema.js`)
- `units` — eining (t.d. `Individer`, `Kolonier`, `Tuer`; `selected: true` gir berre førehandsval — feltet skal aldri låsast for brukaren)
- `discoveryMethods` — funnmåte/metode (t.d. `Håv`, `Lysfelle`, `Hørt`; `selected: true` gir berre førehandsval — feltet skal aldri låsast for brukaren)

---

## Steg 2: Registrer artsgruppa i `public/data/artsgrupper/index.json`

Legg til ei ny oppføring i `groups`-lista i `public/data/artsgrupper/index.json`:

```json
{
  "id": "<ID>",
  "nameNb": "<Namn bokmål på>",
  "nameNn": "<Namn nynorsk på>",
  "icon": "<Emoji>",
  "enabled": true,
  "requiresPrivateSite": true,
  "hasOfflineSpecies": false,
  "csvTemplate": "standard",
  "listsFile": "/data/artsgrupper/gruppe_<ID>.json",
  "defaultPills": [
    { "label": "<Standard 1 aktivitet>", "value": "<AO-verdi>" },
    { "label": "<Standard 2 aktivitet>", "value": "<AO-verdi>" }
  ],
  "voiceSeedNames": [
    "<representativ art 1>", "<representativ art 2>", "..."
  ]
}
```

**Viktig:**
- `requiresPrivateSite` må vera `true` for alle andre artsgrupper enn fugl (`8`) — Artsobservasjonar tillèt ikkje offentlege fuglelokalitetar for andre grupper.
- **Artssøk og talesøk (`nb-whisper-base-ONNX`) skal strengt følgja aktiv artsgruppe (`speciesGroupId`):**
  - Både vanleg søk (`species-search.js`), talesøk (`tale.js`, `whisper-manager.js`) og backend (`/api/species`, `/api/tale-kommando`) må berre tillata artar som høyrer til den artsgruppa appen er innstilt på.
  - Når `speciesGroupId != "8"` må koden **aldri** søkja i, prompta med eller falla tilbake på fuglebasen (`norske_arter.json` / `searchOfflineSpecies`).
  - For mindre grupper (< 100 KB) som skal ha feilstavingsstøtte og offline-søk kan me generera `public/data/artsgrupper/arter_<ID>.json` med `python3 tools/sync_species_group_species.py --group <ID>` og setja `"hasOfflineSpecies": true` + `"speciesFile": "/data/artsgrupper/arter_<ID>.json"` i `index.json`; `searchOfflineGroupSpecies()` held dette heilt åtskilt frå fuglebasen.
  - Legg inn 15–40 representative norske artsnamn for den nye gruppa i `"voiceSeedNames"` i `public/data/artsgrupper/index.json` (valfritt, men tilrådd), slik at NB-Whisper får rett domenekontekst utan fuglenamn.
- Når det er 3 eller fleire aktiverte grupper i `index.json`, byter `public/js/species-group-nav.js` automatisk toppmeny-knappen frå 1-trykks veksling til ein kompakt nedtrekksmeny med alle aktiverte grupper.
- `public/settings.html` viser automatisk eiga hurtigpille-fane for den nye artsgruppa.
- Backend (`src/species_groups.py`, `src/api_handlers.py`, `src/ao_import.py`, `src/ao_import_httpx.py`) godtek automatisk den nye ID-en utan kodeendring.

---

## Steg 3: Nynorsk-omsetjingar (valfritt, men tilrådd)

`gruppe-skjema.js` og `storage.js` fell trygt tilbake til kanonisk bokmål for uomsette verdiar, slik at nye grupper fungerer med ein gong. For full nynorskstøtte:
1. Legg til manglande `activity.<id>`, `unit.<nokkel>`, `discovery_method.<nokkel>` og eventuelle nye `index.common.stage_*`-nøklar i både `public/js/i18n/nb.js` og `public/js/i18n/nn.js`.
2. Lagra/sendt verdi mot AO skal **alltid** vera kanonisk bokmål (round-trip via `*BokmalName()` i `public/js/storage.js`).

---

## Steg 4: Service Worker (`public/sw.js`)

- Legg til `'/data/artsgrupper/gruppe_<ID>.json'` (og eventuelt `'/data/artsgrupper/arter_<ID>.json'` dersom fila er under 100 KB) i `STATIC_ASSETS` i `public/sw.js` slik at skjemaet fungerer offline på cacha private lokalitetar.
- **Ikkje** precach store artslister (> 100 KB) i `sw.js` — fuglebrukarar som aldri bruker gruppa skal ikkje lasta ned tusenvis av insekt- eller planteartar.

---

## Steg 5: Verifisering før aktivering og deploy til Synology NAS (`kryss.ifix.no`)

1. **Automatiske testar:**
   ```bash
   python3 -m pytest tests/test_species_groups.py tests/test_ao_import.py tests/test_ao3_import.py --maxfail=3
   npm test   # dersom npm/vitest er tilgjengeleg i miljøet
   ```
2. **UI- og tommelkontroll på mobil:**
   - Opna `/arter.html?gruppe=<ID>` og sjekk at berre felt med ikkje-tomme lister visast, og at eventuelle førehandsvalde standardverdiar (`units`/`discoveryMethods`) kan endrast fritt utan å vera låste.
   - Søk opp ein art i gruppa (både med tekstsøk og talesøk), vel ein eigen privat lokalitet, og registrer eit funn med tommelen.
   - Verifiser at søk og talesøk i `/arter.html?gruppe=<ID>` **aldri** returnerer fuglar eller slår opp i `norske_arter.json`, og berre godtek artar med rett `speciesGroupId`.
   - Stadfest at funnet dukkar opp i den delte ③-lista både på `/arter.html?gruppe=<ID>` og på `/` (fuglesida), og kan redigerast med ✎.
   - Stadfest at fuglelokaliteten på `/` (`current_place_v1`) er urørt etter å ha valt privat lokalitet på `/arter.html`.
3. **Verifiser AO2-CSV-kolonnar og AO3-import (KRITISK):**
   - Test import av eit **upublisert utkast** mot AO2 (eller AO3) for den nye artsgruppa.
   - Verifiser at `csvTemplate: "standard"` i `src/ao_import.py` passar kolonnane AO2 forventar for denne artsgruppa. Dersom AO2 krev andre kolonnar for gruppa (t.d. substrat/livsmedium), utvid `observations_to_csv()` med ein ny `csvTemplate`-variant — ikkje hardkod gruppe-ID i frontend.
   - Slett testutkastet etter verifisering.
4. **Hugs reglane i `AGENTS.md` og `GEMINI.md`:**
   - Nynorsk (med a-infinitiv) i kommentarar, dokumentasjon, `CHANGELOG.md` og `public/changelog.html`.
   - Ny artsgruppe er ei **MINOR**-endring (`0.X.0`): bump versjon i `package.json`, `public/js/version.js` og synkroniserte HTML/SW-referansar (`CACHE_NAME` i `public/sw.js`), og legg inn ny oppføring øvst i `CHANGELOG.md` og `public/changelog.html` (aldri auk `MAJOR` automatisk).
   - Ikkje skriv til `public/data/` under køyring.