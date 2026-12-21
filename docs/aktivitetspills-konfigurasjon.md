# Konfigurerbare aktivitetspills i Kryss

## Oversikt

Brukaren kan konfigurera kva aktivitetar som blir viste som hurtigknappar (pills) i registreringsgrensesnittet.

## Funksjonalitet

- **Dynamisk liste:** Brukaren vel fritt frå alle aktivitetar i `public/data/activities.json`.
- **0–8 pills:** Kan ha ingen, få eller mange hurtigknappar (standard er 4).
- **Eigendefinert rekkjefølgje:** Brukaren avgjer rekkjefølgja.
- **Konteksttilpassa:** Enkelt å endra ut frå sesong eller lokalitet.

## Brukarrettleiing

### Konfigurera pills

1. Gå til **Innstillingar** (trykk ⚙️ eller `/settings.html`).
2. Opna seksjonen **«Aktivitets-hurtigknappar (0–8)»**.
3. For å endra ein pill: vel ønskt aktivitet i nedtrekksmenyen.
4. For å leggja til ein ny pill: trykk **«+ Legg til aktivitet»** og vel aktivitet.
5. For å fjerna ein pill: trykk 🗑️-knappen ved sida av pillen.

### Døme på oppsett

**Sommaroppsett:**
```
Sang/spill
Revirhevdende
Næringssøkende
Hekkefunn
```

**Vinter/trekk-oppsett:**
```
Trekkende mot N
Trekkende mot S
Rastende
Overflygende
```

**Sjø-oppsett:**
```
Svømmende
Dykkende
Overflygende
Rastende
```

## Teknisk implementasjon

### `localStorage`-skjema

**Nøkkel:** `activityPills_v1`

**Format:**
```json
{
  "version": 1,
  "pills": [
    { "label": "Stasjonær", "value": "23", "short": "Stasj" },
    { "label": "Rastende", "value": "22" },
    { "label": "Overflygende", "value": "24" }
  ]
}
```

**Felt:**
- `label`: Kanonisk bokmålsnamn på aktiviteten (brukt til matching mot `<select>` og AO-import).
- `value`: Aktivitets-ID i `activities.json`.
- `short` *(valfritt)*: Kort visningsnamn på pill-knappen (maks 5 teikn). Tomt/utelate → viser fullt namn.

### Forkortingar

Pill-knappane kan visa eit kort namn i staden for fullt aktivitetsnamn:
- Kortnamnet er **berre visning** – trykk matchar framleis på fullt `label` mot `<select>`.
- Ved forkorting blir `title` sett til fullt namn (tooltip).
- I innstillingar finst ein **«Føreslå forkortingar»**-knapp med nedtrekksmeny for **maks lengde** (1–5 teikn, standard 3). Forslaga blir laga av `suggestActivityShort()` i `public/js/storage.js` med store bokstavar:
  - **Grunnregel:** Aktivitetar på eitt ord får 1 bokstav (Rastende → `R`). Aktivitetar på fleire ord får første bokstav frå kvart ord (delt på mellomrom og `/`), avkorta til valt maks lengde.
  - **Spesialreglar:** «Trekkende mot `<retning>`» utelèt «mot» og beheld retninga (`TSØ`/`TSA`). «Lokkelyd, øvrige lyder» blir `L`. «Sang/spill i hekketid og passende hekkebiotop» blir `SIH` ved maks lengde 3.
  - Knappen fyller **tomme** felt og byter ut tidlegare automatiske forslag (`isAutoSuggestedShort()`), men overskriv aldri eigne kortnamn.

### Migrering og bakoverkompatibilitet

Eldre oppsett med `activityPillCount` blir automatisk migrert til `activityPills_v1` ved første lasting.

### Relevante filer

- `public/js/storage.js` – `saveActivityPills()`, `loadActivityPills()`, `suggestActivityShort()`, `migrateFromOldPillCount()`
- `public/js/observation-commit.js` – render og bruk av hurtigknappane
- `public/settings.html` – innstillings-UI med dynamisk liste og forkortingar
- `public/data/activities.json` – aktivitetsdata

### Testing

```bash
npm test                                          # vitest (frå repo-rota)
cd tests/e2e_playwright && npm test -- pill-sortering.spec.ts
```
