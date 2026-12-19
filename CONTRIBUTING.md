# Bidrag til Kryss (`kryss.ifix.no`)

Takk for at du vurderer å bidra til dette prosjektet!

## Om prosjektet

**Kryss** (`kryss.ifix.no`, vidareutvikla frå `enkel-ao`) er eit **personleg prosjekt** utvikla primært for eigen bruk i felt og delt for transparens. Prosjektet er open kjeldekode under MIT-lisens, men det er viktig å ha realistiske forventningar.

## Korleis bidra

### 🐛 Rapporter feil
- Opna ei GitHub Issue med skildring av problemet
- Ta gjerne med:
  - Kva nettlesar og operativsystem du bruker (t.d. Chrome på Android eller Safari på iOS)
  - Kva du forventa skulle skje
  - Kva som faktisk skjedde
  - Skjermbilete dersom relevant

### 💡 Føreslå funksjonar
- Opna ei GitHub Issue med «Feature Request» i tittelen
- Skildra kva du ønskjer og kvifor det ville vore nyttig ute i felt
- Ver gjerne detaljert!

### 🔧 Pull Requests
- Pull requests blir tekne godt imot, men utan garanti for når dei blir gjennomgåtte
- Før du investerer mykje tid i ei stor endring, opna gjerne ei issue først for å diskutera
- Sørg for at koden din:
  - Følgjer eksisterande kodestil (nynorsk med a-infinitiv)
  - Fungerer einhands med tommel på mobil og støttar offline-first
  - Ikkje bryt eksisterande funksjonalitet

## Forventningar

⚠️ **Viktig å vita:**
- Dette er eit hobbyprosjekt eg vedlikeheld på fritida mi
- Det er **ingen garanti** for svar på issues eller gjennomgang av PR-ar
- Eg kan velja å ikkje implementera føreslegne funksjonar
- Prosjektet blir utvikla først og fremst etter mine eigne behov i felt

Men eg set stor pris på all tilbakemelding! Sjølv om eg ikkje alltid rekk å svara eller implementera alt, les eg det som kjem inn.

## Teknisk

- **Backend:** Python 3.12, `http.server.ThreadingHTTPServer` — ingen web-rammeverk. Nokre få eksterne pakkar (`httpx`, `supabase`, `python-dotenv`, `user-agents`), sjå `requirements.txt`
- **Frontend:** Vanilla JavaScript (ES6-modular), HTML, CSS — ingen rammeverk, ingen byggjesteg
- **Design og ergonomi:** Offline-first PWA laga for einhands tommelbruk i felt (inkl. innebygd tommeltastatur, offline kartcaching og lokal taleattkjenning via `nb-whisper-base-ONNX`)
- **API:** Proxyer Artsobservasjoner.no, Artsdatabanken, Kartverket og OpenStreetMap Nominatim
- **Drift:** Docker på Synology DS923+ NAS bak Cloudflare (`kryss.ifix.no`)

---

# For deg som skal bidra med kode

Denne delen er for deg som er invitert inn, eller som vil jobba med meir enn ein liten PR.

## Bruker du Claude Code eller Antigravity? Start her

Dette er den raskaste vegen inn, og du treng ikkje kjenna kodebasen frå før.

Repoet er sett opp for AI-assistert utvikling: `CLAUDE.md` i rota skildrar heile arkitekturen, og ferdige skills i `.agents/skills/` og `.claude/` dekkjer konvensjonar, arkitekturvurderingar, nye artsgrupper og teststrategi.

```bash
npm install -g @anthropic-ai/claude-code   # eller sjå [claude.com/claude-code](https://claude.com/claude-code)
cd kryss
claude
```

Eit fornuftig første oppdrag er å be om hjelp til å få appen til å køyra: *«Få denne appen til å køyra lokalt og sei frå når han svarer.»*

To ting er verde å seia eksplisitt til agenten:

- **Produksjonsutrulling på NAS-en krev godkjenning frå eigaren.**
- **Be om små, avgrensa endringar.** Store omskrivingar i `observations.js`, `server.py` eller AO-importen er risikable sjølv for den som kjenner koden.

Du er framleis ansvarleg for det du sender inn: les gjennom endringa, og køyr testane før du opnar PR. Begge delar står skildra under.

## Bruker du eit anna KI-verktøy?

Gemini CLI, Codex, Cursor, Copilot og dei fleste andre les `AGENTS.md` i rota. Ho peikar vidare hit og til `CLAUDE.md`, og samlar i tillegg dei tinga som erfaringsmessig går gale når ein agent jobbar i repoet — særleg verktøyartefaktar som snik seg inn i commits, og kall mot eksterne API som skalerer med antal brukarar. Les ho før du set verktøyet i gang.

## Oppsett

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
npm install                 # kun testverktøy (vitest, Playwright)

# DB_PATH bør setjast lokalt — sjå under
DB_PATH=./stats.db python3 server.py     # http://localhost:3000
```

**Set `DB_PATH`.** Standardverdien er `/data/stats.db`, som er eit Docker-volum i drift og ikkje finst på ein vanleg Mac eller Linux-maskin. Utan den startar serveren heilt fint og kjerneflyten verkar, men alt som lagrar serverside er dødt: **fellestur, deling av funn, tilbakemeldingsskjemaet og statistikk**. Du ser det som `[WARNING] ... Read-only file system: '/data'` i oppstartsloggen. `stats.db` er allereie i `.gitignore`.

**Appen køyrer fint utan noko som helst oppsett utover dette.** Desse er alle valfrie, og manglar dei, degraderer appen pent i staden for å feila:

| Manglar | Konsekvens lokalt |
|---|---|
| `DB_PATH` | Sjå over — bør setjast. Utan den verkar ikkje fellestur, deling, tilbakemelding eller statistikk |
| `LOCATION_DB_PATH` | Stadssøk utan AO-innlogging gir ingen treff. DB-en er ~78 MB og ligg ikkje i repoet |
| `SUPABASE_URL` / `_KEY` | Ingen analytics-logging. Alt anna verkar |
| AO-innlogging | Artssøk og kart verkar; direktesending til AO gjer ikkje |
| SMTP-variablar | Tilbakemeldingsskjemaet lagrar, men varslar ingen |

Ser noko tomt ut lokalt, er det altså oftast dette — ikkje ein feil du har innført.

## Testar

Tre suitar. Køyr dei to første før kvar PR:

```bash
python3 -m pytest --maxfail=3        # backend
npm test                            # vitest — MÅ køyrast frå repo-rota
cd tests/e2e_playwright && npm test  # E2E, krev server på :3000
```

⚠️ `npm test` tyder **vitest** frå repo-rota og **Playwright** inne i `tests/e2e_playwright/`. Lett å blanda.

⚠️ Playwright-suiten har ein del kjende, pre-eksisterande avvik. Køyr han før endringa di òg, og samanlikn — elles jaktar du på feil du ikkje har innført.

## Konvensjonar

- **Nynorsk (med a-infinitiv) og pronomenet «me»** i kodekommentarar, commit-meldingar, dokumentasjon, `CHANGELOG.md` og nynorsk UI-tekst (`nn.js`). (Unntak: kanoniske arts- og feltverdiar som må sendast som bokmål mot Artsobservasjonar.no)
- **Ingen `Co-Authored-By`** i commit-meldingar
- Hald diffen så liten som oppgåva tillèt
- Eksterne API-feil skal gi **degradert svar** (status 200, tom liste eller lokal kø) — aldri ein 500. AO og Nominatim feilar jamleg, og appen skal overleva det utan dekning
- SQL alltid parameterisert (`?`) — aldri f-strings
- Input `font-size` minimum 16px, elles zoomar iOS inn ved fokus
- Fargar frå `public/css/1-tokens.css` — aldri hardkoda hex
- Touch-targets minst 44px og plassert i nedre tommelsone

## Arbeidsflyt

1. Jobb på ei eiga branch — ikkje commit direkte på `main`
2. Køyr `pytest` + `vitest`
3. Opna PR med kort skildring: kva er endra, kvifor, og korleis det er testa
4. **Oppdater versjon og endringslogg ved kvar kodeendring.** Følg Semantic Versioning (`0.1.0`+): auk `MINOR` ved ny funksjonalitet/artsgrupper og `PATCH` ved feilrettingar/UI-justeringar (aldri `MAJOR` automatisk). Synkroniser `package.json`, `public/js/version.js`, HTML/SW-referansar (`CACHE_NAME` i `public/sw.js`), og legg ny oppføring på **nynorsk (a-infinitiv)** øvst i `CHANGELOG.md` og `public/changelog.html`.
5. Verifiser lokalt/på staging før deploy til produksjon på Synology NAS (`kryss.ifix.no`), som krev eksplisitt godkjenning frå eigaren.

## Eit par feller som har bite før

- **Service Worker-cache:** frontend-endringar når ikkje installerte PWA-ar før `CACHE_NAME` i `public/sw.js` bumpast. Nye JS-filer og små datafiler (`< 100 KB`) må i tillegg leggjast i `STATIC_ASSETS`
- **Cloudflare cacher JS i fire timar:** legg du til ein ny namngitt eksport i ein modul andre importerer, kan brukarar få ein gammal kopi og ein `SyntaxError` som drep heile sida. Importen må då versjonerast med `?v=`
- **AO-direkteimporten er skjør** — han snakkar med eit skjema me ikkje eig. Endringar der er høg risiko; spør før du går inn i han

Takk! 🐦
