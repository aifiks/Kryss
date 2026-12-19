---
name: versjonering-og-endringslogg
description: Obligatorisk arbeidsflyt for Semantic Versioning (0.1.0+) og oppdatering av CHANGELOG.md og public/changelog.html på nynorsk ved kvar kodeendring i Kryss.
user-invocable: true
---

# Versjonering og endringslogg (Kryss)

Følg alltid Semantic Versioning (`MAJOR.MINOR.PATCH`), med start på `0.1.0`. Kvar gong kode blir endra, skal versjonsnummeret og endringsloggen oppdaterast automatisk etter desse reglane:

## 1. Reglar for versjonsnummer (`MAJOR.MINOR.PATCH`)

- **MAJOR (`0` → `1`):** Skal ALDRI aukast automatisk. Behald `0` heilt til brukaren eksplisitt gir beskjed om at appen er klar for `1.0.0`.
- **MINOR (`0.X.0`):** Auk med `+1` (og nullstill `PATCH` til `0`) når det blir lagt til ny funksjonalitet eller nye artsgrupper (t.d. pattedyr, sommerfuglar, plantar, nye eksportverktøy eller større UI-modular).
- **PATCH (`0.1.X`):** Auk med `+1` ved feilrettingar, justering av eksisterande UI/fargar/layout, oppdatering av artslister/namn eller ytelsesforbetringar utan ny funksjonalitet.

## 2. Kor versjonen skal oppdaterast

Bruk skriptet **`tools/bump_version.py`** i staden for manuell redigering:
```bash
python3 tools/bump_version.py patch --fixed "**Emne:** Kort skildring."
python3 tools/bump_version.py minor --added "**Emne:** Kort skildring."
python3 tools/bump_version.py --check
```
(Støttar òg `--changed`, `--dry-run`, `--no-sw` og `--date ÅÅÅÅ-MM-DD`.)

Skriptet held desse stadene synkroniserte:

1. `package.json` (`"version"`)
2. `public/js/version.js` (`VERSION` og `APP_VERSION` — nytta i «Om»-sida, hjelp og footer)
3. `public/index.html` (inline `VERSION`-konstantar for SW og footer + `?v=X.Y.Z` på `style.css`, `/js/main.js`, `/js/force-update.js`)
4. `public/arter.html` (`<span id="version">`, `/js/arter.js?v=X.Y.Z`, `/js/force-update.js?v=X.Y.Z`)
5. `public/map.html` (`/js/map.js?v=X.Y.Z`)
6. `public/js/offline-db.js` (`SERVICE_WORKER_URL = '/sw.js?v=X.Y.Z'`)
7. `public/js/i18n.js` (`./i18n/nb.js?v=X.Y.Z` og `./i18n/nn.js?v=X.Y.Z`)
8. `public/style.css` (`@import url('css/8-felt-layout.css?v=X.Y.Z')`)
9. `public/sw.js`: Auk `CACHE_NAME` (`kryss-vNN` → `kryss-v(NN+1)`) når frontend-filer er endra.
10. Alle lokale `?v=X.Y.Z`-referansar i `public/` og mock-/import-stiar mot `public/` i `tests/unit/*.test.js` (handtert automatisk av `tools/bump_version.py`).
11. Øvst i `CHANGELOG.md` og `public/changelog.html`.

## 3. Reglar for `CHANGELOG.md` (og `public/changelog.html`)

- Skriv alle endringar på **nynorsk** (med **a-infinitiv**).
- Bruk datoformat `ÅÅÅÅ-MM-DD`.
- Grupper endringane under `### Lagt til`, `### Endra` og `### Retta` (same innhald i `public/changelog.html`).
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

## 4. Obligatorisk sjekk før svar

Ikkje rekn ei kodeendring som ferdig før du har:
1. Vurdert om endringa er `MINOR` eller `PATCH`.
2. Oppdatert versjonsnummeret i koden og `package.json` (og `CACHE_NAME` i `public/sw.js` ved frontend-endring).
3. Lagt inn ei ny oppføring øvst i `CHANGELOG.md` og synkronisert `public/changelog.html`.
