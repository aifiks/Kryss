# Gemini / Google AI Studio & Antigravity

Instruksjonane for dette repoet ligg i **[`AGENTS.md`](AGENTS.md)**. Les den
først, og deretter `CLAUDE.md` for arkitekturen og `CONTRIBUTING.md` for
oppsett og testing.

To ting som gjeld særskilt for AI-verktøya:

- **`.aistudio/` skal aldri commitast.** Planar og «brain»-artefaktar er
  arbeidsnotata dine, ikkje ein del av appen. Katalogen er i `.gitignore`.
- **Nynorsk (med a-infinitiv) og pronomenet «me»** i kodekommentarar,
  commit-meldingar, dokumentasjon, `CHANGELOG.md`, `public/changelog.html` og
  nynorsk UI-tekst (`nn.js`). (Unntak: bokmål UI-tekst i `nb.js` og
  kanoniske arts- og feltverdiar som må sendast som bokmål mot Artsobservasjoner.no.)

## Versjonering og endringslogg (Kryss)

Følg alltid Semantic Versioning (`MAJOR.MINOR.PATCH`), med start på `0.1.0`. Kvar gong kode blir endra, skal versjonsnummeret og endringsloggen oppdaterast automatisk etter desse reglane:

### 1. Reglar for versjonsnummer (`MAJOR.MINOR.PATCH`)
- **MAJOR (`0` → `1`):** Skal ALDRI aukast automatisk. Behald `0` heilt til brukaren eksplisitt gir beskjed om at appen er klar for `1.0.0`.
- **MINOR (`0.X.0`):** Auk med `+1` (og nullstill `PATCH` til `0`) når det blir lagt til ny funksjonalitet eller nye artsgrupper (t.d. pattedyr, sommerfuglar, plantar, nye eksportverktøy eller større UI-modular).
- **PATCH (`0.1.X`):** Auk med `+1` ved feilrettingar, justering av eksisterande UI/fargar/layout, oppdatering av artslister/namn eller ytelsesforbetringar utan ny funksjonalitet.

### 2. Kor versjonen skal oppdaterast
Bruk skriptet **`tools/bump_version.py`** i staden for manuell redigering — det synkroniserer alle relevante filer, aukar `CACHE_NAME` i `public/sw.js` og oppdaterer `CHANGELOG.md` og `public/changelog.html` samstundes:
```bash
python3 tools/bump_version.py patch --fixed "**Emne:** Kort skildring."
python3 tools/bump_version.py minor --added "**Emne:** Kort skildring."
python3 tools/bump_version.py --check   # kontroller synk
```
(Støttar òg `--changed`, `--dry-run`, `--no-sw` og `--date ÅÅÅÅ-MM-DD`.)

Skriptet held desse filene synkroniserte:
- `package.json` (`"version"`)
- `public/js/version.js` (`VERSION` og `APP_VERSION`, som visast i «Om»-sida, hjelp, `arter.html` og `index.html`)
- `public/js/offline-db.js` (`SERVICE_WORKER_URL`) og inline `VERSION` i `public/index.html` (for `/sw.js?v=X.Y.Z`) — `server.py` legg på `?v=` dynamisk på JS-modular, HTML-ressursar og `style.css`, så kjeldefilene skal ikkje ha hardkoda `?v=`
- `CACHE_NAME` i `public/sw.js` (auk `kryss-vNN` ved frontend-endringar slik at installerte PWA-ar hentar ny kode)
- Øvst i `CHANGELOG.md` og `public/changelog.html`

### 3. Reglar for `CHANGELOG.md` (og `public/changelog.html`)
- Skriv alle endringar på **nynorsk** (med a-infinitiv).
- Bruk datoformat `ÅÅÅÅ-MM-DD`.
- Grupper endringane under `### Lagt til`, `### Endra` og `### Retta`.
- Hald skildringane korte, konkrete og forståelege for sluttbrukarar i felt.
- Bruk truleg aldri ordet «samt» i endringsloggen (på nynorsk heiter det «jamt og samt»). Erstatt det heller med «og» eller «i tillegg til».

**Eksempel på format i `CHANGELOG.md`:**
```markdown
## [0.2.0] - 2026-12-11
### Lagt til
- Støtte for pattedyr som eiga artsgruppe.
### Endra
- Oppdatert fargepalett og luft mellom knappar for betre tommelbruk i felt.
### Retta
- Fiksa visning av lokalitetsfarge når GPS-posisjon er aktiv.
```

### 4. Obligatorisk sjekk før svar
Ikkje rekn ei kodeendring som ferdig før du har:
1. Vurdert om endringa er `MINOR` eller `PATCH`.
2. Oppdatert versjonsnummeret i koden og `package.json` (og `CACHE_NAME` i `public/sw.js` ved frontend-endring).
3. Lagt inn ei ny oppføring øvst i `CHANGELOG.md` og synkronisert `public/changelog.html`.

