# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) and other AI agents when working with **Kryss** (`kryss.ifix.no`, forked from `enkel-ao`).

## Project Overview

**Kryss** (`kryss.ifix.no`) is an offline-first Norwegian field observation Progressive Web App (PWA) designed for one-handed thumb operation on mobile phones (Android/Samsung and iOS/Safari) across all taxa groups (birds, mammals, etc.), with offline map caching, local client-side speech recognition (`nb-whisper-base-ONNX`), and direct import/CSV export to Artsobservasjoner.no.

**Core Tech:** Python 3.12 + `http.server.ThreadingHTTPServer`, vanilla HTML/CSS/JS frontend (ES6 modules), Docker on Synology DS923+ NAS (32 GB RAM) behind Cloudflare (`kryss.ifix.no`), optional Supabase logging.

## Language & Style Convention

- **All code comments, commit messages, documentation, logs, `CHANGELOG.md`, `public/changelog.html`, and Nynorsk UI text (`nn.js`) MUST be written in Norwegian Nynorsk (with a-infinitive and the pronoun «me»).**
- Exception: Canonical species names, activity names, and field values sent to Artsobservasjoner.no must remain in canonical Bokmål (`*BokmalName()` round-trip in `storage.js`).

## Commands

### Local Development
```bash
python3 server.py          # Start server on port 3000
# or: npm run dev
```

### Running Tests
```bash
# Python unit tests
python3 -m pytest --maxfail=3

# JS unit tests (vitest, from repo root — NOT from tests/e2e_playwright/)
npm test                   # tests/unit/*.test.js, jsdom environment, see vitest.config.js

# E2E tests (Playwright)
cd tests/e2e_playwright
npm test                   # Against live server at localhost:3000
npm run test:mock          # With mock server
npm run test:with-mock     # Start mock + run tests
```
**NB:** `npm test` means different things depending on where it is run — repo root (vitest) vs. `tests/e2e_playwright/` (Playwright). For frontend changes, run all three test types.

### Docker & Deploy (Synology DS923+ NAS / `kryss.ifix.no`)
```bash
make build                 # Build Docker image
make run                   # Run container on port 3000
docker-compose up --build  # Run with mock Nominatim (safe for load testing)

# Deploy to Synology DS923+ NAS (primary production at kryss.ifix.no)
# Run pytest + npm test (vitest) manually first, then deploy via Git/Docker script on NAS
```

### Lokasjons-DB import (run when needed, ~40 min)
```bash
# Populate LocationDB with all public Norwegian AO locations
LOCATION_DB_PATH=/sti/til/locations.db python3 tools/import_ao_locations.py

# Enrich with municipality/county data afterwards (~60 min, Nominatim 1 req/sec)
LOCATION_DB_PATH=/sti/til/locations.db python3 /tmp/enrich2.py
```

### Artsdata (run when needed, never per user)
```bash
# Fresh observation counts (antallFunn) from AO — 3 calls. Cadence: monthly/before release
python3 tools/sync_species.py
python3 tools/sync_species.py --dry-run        # preview changes

# Group taxa (families, orders, «ub. …») — ~31 calls with 1 sec pause
python3 tools/sync_species_groups.py --dry-run
python3 tools/sync_species_groups.py

# Additional species groups (lists and optional <100 KB offline species lists)
python3 tools/sync_species_group_lists.py --list
python3 tools/sync_species_group_lists.py --group <ID>
python3 tools/sync_species_group_species.py --group <ID>
```
`public/data/norske_arter.json` and `public/data/artsgrupper/*` are bundled into the Docker image and precached by the service worker (only `< 100 KB` group files are precached). Data shared by all users is fetched once here, never per user keystroke.

**Gruppe-takson** are marked `erGruppe: true` and `gruppeType: 'ubestemt' | 'familie'`, and intentionally lack `antallFunn` so they sort at the bottom without competing with species. `tests/test_offline_species_data.py` guards both parts. See `docs/artssok-rangering.md`.

### Load Testing
```bash
python3 tools/load_test.py --mode gentle --requests 100 --concurrency 10
# Modes: static, mixed, gentle, ramp, soak, spike, smoke
```

## Architecture

### Request Routing (`server.py`)
The `Handler` class routes requests:
- `/` → `public/index.html` (Birds, `speciesGroupId = "8"`, optimized one-handed thumb keyboard + public/private AO sites)
- `/arter.html?gruppe=<ID>` → Data-driven form for all non-bird species groups (`speciesGroupId != "8"`), strictly requiring private sites while sharing the selected location (`current_place_v1`, reset only when switching from a public site) and observation list (`fugleobservasjoner_v1`)
- `/api/species?search=X` → proxies to artsobservasjoner.no (HTML scraping + JSON extraction), strictly filtered by active `speciesGroupId`
- `/api/reverse?lat=X&lon=Y` → proxies to Nominatim for reverse geocoding
- `/api/tale-kommando` (POST) → server-side speech command fallback (`src/tale.py`, requires `GEMINI_API_KEY`, quota 60/10 min per IP). Note: Primary speech recognition in **Kryss** runs locally client-side via `@huggingface/transformers` and `onnx-community/nb-whisper-base-ONNX` with seasonal species probability weighting and group-specific `voiceSeedNames`.
- `/api/ao-status` (GET) → `{nede, status}` for the yellow «AO er nede» banner (`src/ao_status.py`, `public/js/ao-status.js`). Cached server-wide: 60 s up, 15 s down.
- `/api/stedsnavn?lat=X&lon=Y` → place name suggestions from Kartverket (`public/js/stedsnavn.js`). Never auto-fills without user tap. Kartverket error → `{navn: []}`/200.
- `/api/ao-sites?lat=X&lon=Y&size=M` → fetches nearby observation locations from Artsobservasjoner (both private and public, maxSites=1000). Color-coded in UI according to AO standards (public site vs. private site vs. current GPS position).
- `/api/ao-autocomplete?term=X[&lat=Y&lon=Z]` → location autocomplete: searches local SQLite `LocationDB` first (no login required), then AO if logged in. Returns distance, `isSuper`, `isPrivate`, `subvalue`.
- `/api/ao-rarity?taxonId=X&siteId=Y&date=YYYY-MM-DD` → real-time rarity check proxying AO's `/SubmitSighting/GetSite` + `/SubmitSighting/ValidateTaxonAndArea`. Cached in `location_db.py` (30-day TTL). Unauthenticated or AO error → `{}`/200.
- `/api/ao-login` (POST) → logs in to AO with username/password, returns `loginToken` + `authCookie`.
- `/api/ao-import` (POST) and `/api/ao-import-stream` (POST, SSE progress) → direct publication of observations to AO (CSV import + publish) across all species groups. Uses **scoped publishing** (`#imp-xxxx` marker in private comment) whenever AO's review queue was non-empty prior to import. Fail-safe: if queue count is `None`, assumes non-empty.
- `/api/ao-my-sightings` (POST) → user's published sightings at AO (`src/ao_sightings.py`), resetting inherited search filters via `_nullstill_arvede_kriterier()`.
- `/api/ao-upload-image` (POST) → attach photo to an already published sighting (`MAX_UPLOAD_BODY_BYTES`, up to 10 photos/sighting).
- `/api/ao-queue-count` (POST) → checks pending sightings in AO's review queue (`{'count': N}` or `{'count': null}`).
- `/api/logview` (POST) → optional Supabase page view logging.
- `/api/feedback` (POST), `/api/feedback-status` (POST), `/s/<hemmelighet>/tilbakemeldinger` → user feedback stored in `src/feedback_store.py` (SQLite `stats.db`), honeypot + per-IP rate limiting, background email notification via `src/email_notify.py`.
- `/api/share` (POST), `/api/share-update` (POST), `/api/share-delete` (POST), `/d/<slug>`, `/mine-delinger.html` → shareable trip status links (`src/share_store.py`, 14-day TTL, coordinates stripped, `hideUntil` blocked, progressive JPEG downscaling to ~50 KB).
- `/api/arbeidsliste-overforing` → cross-device private working list sync verified against AO user ID (24h bearer session, 7-day copy expiry).
- `/api/fellestur` (POST/GET), `/api/fellestur-oppdater` (POST), `/api/fellestur-sync` (POST), `/api/fellestur-peer/<kode>/events` (POST) → shared trip logbook (`src/fellestur_store.py`) and cross-app federation (`src/fellestur_peer.py`).
- `/s/<hemmelighet>` → admin statistics (`src/adminsti.py`, persisted in Docker volume `/data/admin_sti.txt`, wrong path returns 404).
- `/health` → health check endpoint.
- **POST body size limits** enforced in `do_POST` via `_MAX_BODY_PER_PATH` (default 1 MB; returns 413 `{ok: false, error}`).

### Backend Modules (`src/`)
- `api_handlers.py` — External API calls (species search, geocoding, AO sites, autocomplete, rarity check)
- `species_groups.py` — Reads `public/data/artsgrupper/index.json` and validates active taxa groups
- `ao_import.py` — CSV generation for AO2/AO3 import across all species groups (`csvTemplate`)
- `ao_import_httpx.py` — Direct AO import (`httpx` + `curl`) with scoped publishing and SSE progress polling
- `ao_sightings.py` — Fetches and parses user's published sightings from AO
- `ao_status.py` — Monitors AO availability
- `tale.py` — Server-side Gemini speech command parser fallback
- `html_templates.py` — HTML generation for stats and feedback admin pages
- `supabase_log.py` — Optional Supabase analytics logging
- `feedback_store.py` / `email_notify.py` — SQLite feedback storage and SMTP/HTTP notifications
- `share_store.py` — SQLite storage for shared observation links
- `fellestur_store.py` / `fellestur_peer.py` — Shared field trip logbook and peer federation
- `location_db.py` — SQLite cache for ~487k AO locations (`/shared/locations.db` via Docker volume), haversine nearby search, name search, super-site detection, and 30-day area ID cache

### Frontend Modules (`public/js/`)
Pure ES6 modules with no framework, built for **offline-first** and **one-handed thumb ergonomics**:
- `main.js` / `arter.js` / `gruppe-skjema.js` / `species-group-nav.js` — Bird entry page vs. multi-taxa data-driven form and group switcher
- `api.js` — API communication, 1-hour species cache, `hasFreshPrivateSitesCache()`, `fetchAoSitesCached()` (7-day bbox cache), `loggInnMedLagretLegitimasjon()`
- `location.js` / `autocomplete.js` / `map.js` / `kart-visning.js` — Geolocation, AO site merging (`mergeAoSitesWithPrivateCache`), Leaflet map with Kartverket WMTS layers, 3-state visibility toggle (`Alt → Skjul navn → Skjul alt`), pan-and-update (`AUTO_FETCH_RADIUS_M`), and color-coded site markers (public vs. private vs. GPS position)
- `offline-db.js` / `offline-area.js` — Offline map tiles (Kartverket Topo zoom 12 & 15 in Cache API, up to 250 km² free-form polygon/box) and IndexedDB location storage; network mode toggle (`Online` / `Hybrid` / `Offline`)
- `whisper-manager.js` / `tale.js` — Local client-side speech recognition (`onnx-community/nb-whisper-base-ONNX` via `@huggingface/transformers`) with group-restricted vocabulary (`voiceSeedNames`), seasonal species probability weighting, and proper Web Worker/memory cleanup
- `species-matcher.js` / `species_offline.js` — Scoring and ranking for species search (`searchOfflineSpecies` for birds; `searchOfflineGroupSpecies` strictly isolated for other groups)
- `observations.js` / `observation-commit.js` / `edit-modal.js` / `storage.js` — Observation state, visit span locking (`etterregVisitKey`), activity pills (`activityPills_v1`), `saveObservations()` quota error handling, and sent-log (`sent_observations_v1`)
- `rarity.js` / `celebrate.js` — Rarity warning check and full-screen celebration (`prefers-reduced-motion` aware)
- `photo-picker.js` / `bilde-editor.js` / `bilde-rediger-modal.js` — Client-side crop, photographic exposure, and shadow lift (`(1 − L)³`) on canvas before upload
- `share.js` — Trip status link creation, update, revocation, and progressive photo downscaling
- `ui.js` / `header-plass.js` / `modal-tastatur.js` / `ao-status.js` / `version.js` — Thumb-friendly UI layout, dynamic header compression, iOS `visualViewport` modal keyboard anchoring, and version constants

### CSS Architecture (`public/css/`)
- `1-tokens.css` — Design tokens (warm stone/forest palette, AO site color codes). **Never hardcode hex colors in component CSS.**
- `8-felt-layout.css` — One-handed thumb layout, built-in thumb keyboard (left/right grip), bottom-anchored modals/toasts, and dark OLED field theme.

### Test Structure
- `tests/test_*.py` — Python unit tests (`pytest`)
- `tests/unit/*.test.js` — JS unit tests (`vitest`, jsdom), run with `npm test` from repo root
- `tests/e2e_playwright/` — Playwright E2E tests with mock server support

## Key Conventions & Guardrails

### Ergonomics & Mobile Design
- **Thumb-first UI:** Keep primary actions, built-in thumb keyboard (supporting right/left thumb grip), activity quick-register buttons, modal confirmation/close buttons («Ferdig», «Lukk»), and «Angre» toasts in the lower thumb zone.
- **Input font size:** Minimum `16px` on all inputs to prevent iOS Safari auto-zoom.
- **Touch targets:** Minimum `44px` height/width with adequate spacing (`gap`) to prevent mis-taps in cold/wet field conditions.
- **Memory hygiene:** Clean up Web Workers and audio buffers after `nb-whisper-base-ONNX` transcription so mobile browsers do not run out of memory.

### External API Error Handling & Ethics
- External API failures (AO, Nominatim, Kartverket) MUST return graceful degraded responses (empty arrays/objects, status `200`, or queue locally offline) — **never `500`**:
```python
except Exception as e:
    print('Feil ved henting frå Artsobservasjonar:', e)
    self._send_json({'sites': []}, status=200)  # IKKJE 500
```
- Never run aggressive load tests against public APIs. Use `docker-compose` mock or `--mode gentle`.
- Never write to files in `public/data/` at runtime (ephemeral inside Docker container).

### Testkonto på Artsobservasjoner — reglar
Testing mot AO skal **IKKJE** skje med eigaren sin eigen konto. Bruk dedikert testkonto (`kjetil-test` i `.env`, gitignorert):
1. **Standard: publiser ALDRI.** Test import til gjennomgangskøen («Kontroller funn»), verifiser, og slett frå køen etterpå.
2. Dersom publiseringsvegen må testast ende-til-ende: maks 1 funn (antal 1) på eigen privat testlokalitet, **slett straks etter verifisering**, og stadfest med `/api/ao-my-sightings`.
3. **Aldri noko som utløyser sjeldenheitsvarsel** (`/api/ao-rarity` = `Warning` → avbryt straks så frivillige validatorar ikkje får unødig arbeid).
4. **Spør alltid eigaren før kvar publisering.**

### Security & Privacy
- **`Handler._client_ip()`** is the sole source of client IP (`CF-Connecting-IP` behind Cloudflare, or last entry in `X-Forwarded-For`).
- Escape all user-controlled strings in admin views (`html.escape` in HTML, `_js_streng()` inside `<script>`).
- Stored AO credentials in `/data/credentials.json` are bound to SHA-256 hashed login tokens.
- Never include `Co-Authored-By` in git commits.
- Never commit `.env`, `/data/*`, `.aistudio/`, `.cursor/`, `.gemini/`, `.codex/`, `.antigravity/`, or overwrite executable permissions (`100755`) on `*.sh` scripts.

### Environment Variables
- `PORT` (default: `3000`)
- `APP_ENV` (default: empty = production; `staging` enables staging manifest/icons)
- `AO_URL` (default: `https://www.artsobservasjoner.no`)
- `AO_MOBILE_URL` (default: `https://mobil.artsobservasjoner.no`)
- `NOMINATIM_URL` (default: `https://nominatim.openstreetmap.org/reverse`)
- `LOCATION_DB_PATH` (e.g. `/shared/locations.db` mounted as Docker volume on Synology DS923+)
- `SUPABASE_URL`, `SUPABASE_KEY` (optional analytics)
- `GEMINI_API_KEY`, `GEMINI_TALEMODELLER` (optional server-side speech command fallback)
- `ADMIN_STI` / `ADMIN_STI_FIL` (default `/data/admin_sti.txt` on Docker volume)
- `FEEDBACK_NOTIFY_TO`, `FEEDBACK_NOTIFY_FROM`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` (or `RESEND_API_KEY` / `SMTP2GO_API_KEY`)
- `FELLESTUR_PEER_SECRET_PATH`, `FELLESTUR_PEER_PROVIDERS_PATH`
- `ARBEIDSLISTE_OVERFORING` (`0` to disable cross-device working list sync)

### Versjonering og endringslogg (Kryss)
Følg alltid **Semantic Versioning (`MAJOR.MINOR.PATCH`)** med start på `0.1.0`. Ved kvar kodeendring, gjer alltid følgjande før oppgåva blir rekna som ferdig:
1. **Vurder `MINOR` vs `PATCH` (aldri auk `MAJOR` automatisk):**
   - `MAJOR` (`0` → `1`): Hald `0` heilt til brukaren eksplisitt ber om `1.0.0`.
   - `MINOR` (`0.X.0`): Auk med `+1` og nullstill `PATCH` til `0` ved ny funksjonalitet eller nye artsgrupper (t.d. pattedyr, sommarfuglar, plantar, nye eksportverktøy, større UI-modular).
   - `PATCH` (`0.1.X`): Auk med `+1` ved feilrettingar, justering av eksisterande UI/fargar/layout, artslisteoppdateringar eller ytelsesforbetringar utan ny funksjonalitet.
2. **Synkroniser versjonsnummeret alle stader (bruk `python3 tools/bump_version.py patch|minor --added/--changed/--fixed ...`, og `--check` for kontroll):**
   - `package.json` (`"version"`)
   - `public/js/version.js` (`VERSION` og `APP_VERSION`, nytta i `om.html`, `help.html`, `feedback.html` og menyar)
   - `public/index.html` (to inline `VERSION`-konstantar for SW og footer + `?v=X.Y.Z` på `style.css`, `/js/main.js`, `/js/force-update.js`)
   - `public/arter.html` (`<span id="version">`, `/js/arter.js?v=X.Y.Z`, `/js/force-update.js?v=X.Y.Z`)
   - `public/map.html` (`/js/map.js?v=X.Y.Z`)
   - `public/js/offline-db.js` (`SERVICE_WORKER_URL = '/sw.js?v=X.Y.Z'`)
   - `public/js/i18n.js` (`./i18n/nb.js?v=X.Y.Z` og `./i18n/nn.js?v=X.Y.Z`)
   - `public/style.css` (`@import url('css/8-felt-layout.css?v=X.Y.Z')`)
   - **Bump `CACHE_NAME` i `public/sw.js`** (`kryss-vNN` / `enkel-ao-vNN` → `vNN+1`) ved frontend-endringar, så installerte PWA-ar hentar ny JS/CSS. Nye JS/data-filer (`< 100 KB`) må òg inn i `STATIC_ASSETS`.
3. **Oppdater `CHANGELOG.md` og `public/changelog.html`:**
   - Skriv alle endringar på **nynorsk (med a-infinitiv)** og datoformat `ÅÅÅÅ-MM-DD`.
   - Grupper under `### Lagt til`, `### Endra` og `### Retta`.
   - Hald skildringane korte, konkrete og forståelege for sluttbrukarar i felt.
   - Legg nyaste versjon øvst i både `CHANGELOG.md` og `public/changelog.html`.
4. Oppdater relevant dokumentasjon i `docs/` dersom funksjonalitet er endra.
