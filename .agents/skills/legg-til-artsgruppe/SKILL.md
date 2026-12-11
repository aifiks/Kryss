---
name: legg-til-artsgruppe
description: Veiledning og sjekkliste for å legge til og aktivere nye artsgrupper i Enkel-AO (utover fugl og pattedyr). Bruk når brukeren vil støtte en ny artsgruppe som sommerfugler, karplanter, sopp, amfibier/krypdyr eller fisk.
user-invocable: true
argument-hint: "[artsgruppe eller speciesGroupId]"
---

# Legg til ny artsgruppe – enkel-ao

Steg-for-steg-guide for å legge til en ny artsgruppe i Enkel-AO uten å røre fugleflyten (`index.html`/`main.js`) eller duplisere frontend-/backend-kode.

## Arkitekturoversikt

Enkel-AO skiller mellom:
- **Fugl (`speciesGroupId = "8"`):** Egen optimalisert side (`public/index.html` + `public/js/main.js`) med offentlige lokaliteter, lokal fuglebase (`LocationDB`) og offline fugleliste.
- **Alle andre artsgrupper (`speciesGroupId != "8"`):** Håndteres av én felles, datadrevet side (`public/arter.html` + `public/js/arter.js` + `public/js/gruppe-skjema.js`), med kun brukerens egne private lokaliteter (`current_private_place_v1`) og delt komplett observasjonsliste (`fugleobservasjoner_v1`).
- **Én kilde til sannhet:** `public/data/artsgrupper/index.json` leses av både backend (`src/species_groups.py`) og frontend (`loadSpeciesGroupsIndex()` i `public/js/api.js`, header-velgeren i `public/js/species-group-nav.js` og innstillinger i `public/settings.html`).

---

## Steg 1: Finn `speciesGroupId` og hent verdilister fra AO3

Aldri hent verdilister per brukerforespørsel. Kjør synkverktøyet lokalt én gang før release:

```bash
# 1. List alle tilgjengelige artsgruppe-ID-er og antall valg fra AO3 GetAllLists
python3 tools/sync_species_group_lists.py --list

# 2. Forhåndsvis (dry-run) for ønsket artsgruppe-ID (f.eks. 14 for sommerfugler)
python3 tools/sync_species_group_lists.py --group <ID> --dry-run

# 3. Skriv public/data/artsgrupper/gruppe_<ID>.json
python3 tools/sync_species_group_lists.py --group <ID>
```

Sjekk den genererte filen `public/data/artsgrupper/gruppe_<ID>.json`:
- `activities` — aktiviteter (med `value`, `label`, `category`; ID `'23'` markeres `selected: true` hvis den finnes)
- `stages` — alder/stadium (f.eks. `Imago`, `Larve`, `Blomstrende`)
- `genders` — kjønn (tom liste for f.eks. karplanter/sopp → feltet skjules automatisk av `gruppe-skjema.js`)
- `units` — enhet (f.eks. `Individer`, `Kolonier`, `Tuer`; `selected: true` gir kun forhåndsvalg — feltet skal aldri låses for brukeren)
- `discoveryMethods` — funnmåte/metode (f.eks. `Håv`, `Lysfelle`, `Hørt`; `selected: true` gir kun forhåndsvalg — feltet skal aldri låses for brukeren)

---

## Steg 2: Registrer artsgruppen i `public/data/artsgrupper/index.json`

Legg til en ny oppføring i `groups`-listen i `public/data/artsgrupper/index.json`:

```json
{
  "id": "<ID>",
  "nameNb": "<Navn på bokmål>",
  "nameNn": "<Navn på nynorsk>",
  "icon": "<Emoji>",
  "enabled": true,
  "requiresPrivateSite": true,
  "hasOfflineSpecies": false,
  "csvTemplate": "standard",
  "listsFile": "/data/artsgrupper/gruppe_<ID>.json",
  "defaultPills": [
    { "label": "<Standard aktivitet 1>", "value": "<AO-verdi>" },
    { "label": "<Standard aktivitet 2>", "value": "<AO-verdi>" }
  ],
  "voiceSeedNames": [
    "<representativ art 1>", "<representativ art 2>", "..."
  ]
}
```

**Viktig:**
- `requiresPrivateSite` må være `true` for alle andre artsgrupper enn fugl (`8`) — Artsobservasjoner tillater ikke offentlige fuglelokaliteter for andre grupper.
- **Artssøk og talesøk skal strengt følge aktiv artsgruppe (`speciesGroupId`):**
  - Både vanlig søk (`species-search.js`), talesøk (`tale.js`, `whisper-manager.js`) og backend (`/api/species`, `/api/tale-kommando`) må kun tillate arter som tilhører den artsgruppen appen er innstilt på.
  - Når `speciesGroupId != "8"` må koden **aldri** søke i, prompte med eller falle tilbake på fuglebasen (`norske_arter.json` / `species_offline.js`).
  - Legg inn 15–40 representative norske artsnavn for den nye gruppen i `"voiceSeedNames"` i `public/data/artsgrupper/index.json` (valgfri, men anbefalt), slik at NB-Whisper får riktig domenekontekst uten fuglenavn.
- Når det er 3 eller flere aktiverte grupper i `index.json`, bytter `public/js/species-group-nav.js` automatisk toppmeny-knappen fra 1-trykks veksling til en kompakt nedtrekksmeny med alle aktiverte grupper.
- `public/settings.html` viser automatisk egen hurtigpille-fane for den nye artsgruppen.
- Backend (`src/species_groups.py`, `src/api_handlers.py`, `src/ao_import.py`, `src/ao_import_httpx.py`) godtar automatisk den nye ID-en uten kodeendring.

---

## Steg 3: Nynorsk-oversettelser (valgfritt, men anbefalt)

`gruppe-skjema.js` og `storage.js` faller trygt tilbake til kanonisk bokmål for uoversatte verdier, slik at nye grupper fungerer med en gang. For full nynorskstøtte:
1. Legg til manglende `activity.<id>`, `unit.<nokkel>`, `discovery_method.<nokkel>` og eventuelle nye `index.common.stage_*`-nøkler i både `public/js/i18n/nb.js` og `public/js/i18n/nn.js`.
2. Lagret/sendt verdi mot AO skal **alltid** være kanonisk bokmål (round-trip via `*BokmalName()` i `public/js/storage.js`).

---

## Steg 4: Service Worker (`public/sw.js`)

- Legg til `'/data/artsgrupper/gruppe_<ID>.json'` i `STATIC_ASSETS` i `public/sw.js` (små metadatafiler på noen få KB) slik at skjemaet fungerer offline på cached private lokaliteter.
- **Ikke** precach store artslister (> 100 KB) i `sw.js` — fuglebrukere som aldri bruker gruppen skal ikke laste ned tusenvis av insekt- eller plantearter.

---

## Steg 5: Verifisering før aktivering i produksjon

1. **Automatiske tester:**
   ```bash
   python3 -m pytest tests/test_species_groups.py tests/test_ao_import.py tests/test_ao3_import.py --maxfail=3
   npm test   # hvis npm/vitest er tilgjengelig i miljøet
   ```
2. **UI-kontroll:**
   - Åpne `/arter.html?gruppe=<ID>` og sjekk at kun felt med ikke-tomme lister vises, og at eventuelle forhåndsvalgte standardverdier (`units`/`discoveryMethods`) kan endres fritt uten å være låst.
   - Søk opp en art i gruppen (både med tekstsøk og talesøk), velg en egen privat lokalitet, og registrer et funn.
   - Verifiser at søk og talesøk i `/arter.html?gruppe=<ID>` **aldri** returnerer fugler eller slår opp i `norske_arter.json`, og kun godtar arter med riktig `speciesGroupId`.
   - Bekreft at funnet dukker opp i den delte ③-lista både på `/arter.html?gruppe=<ID>` og på `/` (fuglesiden), og kan redigeres med ✎.
   - Bekreft at fuglelokaliteten på `/` (`current_place_v1`) er urørt etter å ha valgt privat lokalitet på `/arter.html`.
3. **Verifiser AO2-CSV-kolonner og AO3-import (KRITISK):**
   - Test import av et **upublisert utkast** mot AO2 (eller AO3) for den nye artsgruppen.
   - Verifiser at `csvTemplate: "standard"` i `src/ao_import.py` matcher kolonnene AO2 forventer for denne artsgruppen. Hvis AO2 krever andre kolonner for gruppen (f.eks. substrat/livsmedium), utvid `observations_to_csv()` med en ny `csvTemplate`-variant — ikke hardkod gruppe-ID i frontend.
   - Slett testutkastet etter verifisering.
4. **Husk reglene i `AGENTS.md`:**
   - Norsk bokmål i all kode, kommentarer og dokumentasjon.
   - Ikke bump versjonsnummer i en PR.
   - Ikke skriv til `public/data/` under kjøring.
